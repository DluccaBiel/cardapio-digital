"""Radar de leads — clínicas odontológicas do DF e entorno a partir da base aberta de CNPJ da Receita Federal.

Roda no GitHub Actions (grátis, 1x/mês + botão manual) ou no seu PC:
    pip install duckdb==2.0.1
    RADAR_TICK_SECRET=... python scripts/radar_receita.py [--conferir] [--ws <slug>]

Lê a cópia pública mensal da base (Hugging Face, formato parquet) só nas colunas necessárias — sem baixar
os ~7 GB — e envia ao Undercut (POST /api/leads/import). O Undercut ignora telefones já cadastrados, então
rodar de novo nunca duplica clínica. LOGS SÓ COM CONTAGENS (o repositório é público): nada de nome/telefone.
"""
import json
import os
import sys
import time
import urllib.request
from datetime import date

import duckdb

CNAE = '8630504'  # 8630-5/04 Atividade odontológica
ENTORNO_GO = ['VALPARAISO DE GOIAS', 'LUZIANIA', 'AGUAS LINDAS DE GOIAS', 'FORMOSA', 'NOVO GAMA', 'CIDADE OCIDENTAL',
              'SANTO ANTONIO DO DESCOBERTO', 'PLANALTINA', 'CRISTALINA', 'ALEXANIA']
PUBLISHERS = ['cnpjaberto', 'andrelacerda23']
PORTE = {'01': 'Microempresa', '03': 'Empresa de pequeno porte', '05': 'Demais'}
HUB = os.environ.get('RADAR_HUB_URL', 'https://undercuthub.vercel.app').rstrip('/')

args = sys.argv[1:]
DRY = '--conferir' in args
WS = args[args.index('--ws') + 1] if '--ws' in args else os.environ.get('RADAR_WS') or None


def http_json(url, data=None, headers=None, timeout=60):
    req = urllib.request.Request(url, data=data, headers={'User-Agent': 'UndercutRadar/1.0', **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def latest_dataset():
    """Cópia mais recente (mês atual → 3 meses atrás), primeiro publicador que tiver os 10 arquivos."""
    y, m = date.today().year, date.today().month
    for back in range(4):
        mm, yy = m - back, y
        while mm <= 0:
            mm, yy = mm + 12, yy - 1
        for pub in PUBLISHERS:
            ds = f'{pub}/cnpj-dados-receita-brasil-{yy}-{mm:02d}'
            try:
                files = [s['rfilename'] for s in http_json(f'https://huggingface.co/api/datasets/{ds}').get('siblings', [])]
            except Exception:
                continue
            need = [f'{p}/{p}{i}.parquet' for p in ('estabelecimentos', 'empresas', 'socios') for i in range(10)] + ['municipios/municipios.parquet']
            if all(f in files for f in need):
                return ds
    raise SystemExit('Nenhuma cópia mensal completa da base encontrada no Hugging Face.')


def title(s):
    s = (s or '').strip().lower()
    out = ' '.join(w if w in ('de', 'da', 'do', 'das', 'dos', 'e') else w[:1].upper() + w[1:] for w in s.split())
    return out[:1].upper() + out[1:]


def phone(ddd, tel):
    d = ''.join(ch for ch in f'{ddd or ""}{tel or ""}' if ch.isdigit())
    if len(d) == 10 and d[2] in '6789':
        d = d[:2] + '9' + d[2:]  # celular antigo com 8 dígitos
    return f'55{d}' if len(d) in (10, 11) and 11 <= int(d[:2]) <= 99 else None


def main():
    t0 = time.time()
    ds = latest_dataset()
    # URLs diretas (sem listar pasta) e um arquivo por vez: o Hugging Face limita leituras por IP (HTTP 429).
    base = f'https://huggingface.co/datasets/{ds}/resolve/main'
    print(f'Base: {ds}')
    con = duckdb.connect()
    con.execute('INSTALL httpfs; LOAD httpfs;')
    con.execute('SET http_retries = 8; SET http_retry_wait_ms = 4000; SET http_retry_backoff = 2;')
    hf_token = os.environ.get('HF_TOKEN', '').strip()  # opcional: conta grátis do Hugging Face = limite maior
    if hf_token:
        safe = ''.join(ch for ch in hf_token if ch.isalnum() or ch in '_-')
        con.execute(f"CREATE SECRET hf (TYPE http, BEARER_TOKEN '{safe}', SCOPE 'https://huggingface.co')")

    def run(sql, what):
        for attempt in range(8):
            try:
                return con.execute(sql)
            except Exception as err:  # 429/queda de rede: espera e tenta de novo
                if attempt == 7 or not any(k in str(err) for k in ('429', 'Too Many', 'HTTP', 'timeout', 'Timeout')):
                    raise
                wait = 60 * (attempt + 1)
                print(f'  {what}: servidor ocupado, nova tentativa em {wait}s')
                time.sleep(wait)

    goset = ', '.join(f"'{c}'" for c in ENTORNO_GO)  # constantes do código, sem entrada do usuário
    run(f"create temp table mun as select codigo, descricao from read_parquet('{base}/municipios/municipios.parquet')", 'municípios')
    for i in range(10):
        src = f"read_parquet('{base}/estabelecimentos/estabelecimentos{i}.parquet')"
        sql = f"""select e.*, m.descricao as municipio_nome from {src} e left join mun m on m.codigo = e.municipio
                  where e.cnae_fiscal_principal = '{CNAE}' and e.situacao_cadastral = '02'
                    and (e.uf = 'DF' or (e.uf = 'GO' and m.descricao in ({goset})))"""
        run(f'create temp table est as {sql}' if i == 0 else f'insert into est {sql}', f'estabelecimentos {i}')
        print(f'  estabelecimentos {i + 1}/10 · {con.execute("select count(*) from est").fetchone()[0]} clínicas ({time.time() - t0:.0f}s)')
    n_est = con.execute('select count(*) from est').fetchone()[0]
    print(f'Clínicas ativas no DF/entorno: {n_est} ({time.time() - t0:.0f}s)')
    con.execute('create temp table bas as select distinct cnpj_basico from est')
    emp, soc = {}, {}
    for i in range(10):
        for r in run(f"""select e.cnpj_basico, razao_social, capital_social, porte_empresa
                         from read_parquet('{base}/empresas/empresas{i}.parquet') e semi join bas using (cnpj_basico)""", f'empresas {i}').fetchall():
            emp[r[0]] = r[1:]
        for b, nome in run(f"""select s.cnpj_basico, nome_socio from read_parquet('{base}/socios/socios{i}.parquet') s
                               semi join bas using (cnpj_basico) where identificador_socio = '2'""", f'sócios {i}').fetchall():
            if len(soc.setdefault(b, [])) < 3:
                soc[b].append(title(nome))
    print(f'Empresas: {len(emp)} · com sócios: {len(soc)} ({time.time() - t0:.0f}s)')

    leads, seen = [], set()
    cols = [d[0] for d in con.execute('select * from est limit 0').description]
    for row in con.execute('select * from est order by data_inicio_atividade desc').fetchall():
        r = dict(zip(cols, row))
        phones = [p for p in (phone(r['ddd1'], r['telefone1']), phone(r['ddd2'], r['telefone2'])) if p]
        ph = next((p for p in phones if len(p) == 13), phones[0] if phones else None)  # celular primeiro
        if not ph or ph in seen:
            continue
        e = emp.get(r['cnpj_basico'], (None, None, None))
        name = title(r['nome_fantasia'] or e[0] or '')[:200]
        if not name:
            continue
        seen.add(ph)
        ini = r['data_inicio_atividade'] or ''
        try:
            capital = float(str(e[1]).replace('.', '').replace(',', '.')) if e[1] not in (None, '') else None
        except ValueError:
            capital = None
        city = title(r['bairro']) or 'Brasília' if r['uf'] == 'DF' else title(r['municipio_nome'])
        address = ', '.join(x for x in [title(f"{r['tipo_logradouro'] or ''} {r['logradouro'] or ''}"),
                                        r['numero'] if r['numero'] and r['numero'] != 'S/N' else None, title(r['bairro'])] if x)
        leads.append({
            'cnpj': f"{r['cnpj_basico']}{r['cnpj_ordem']}{r['cnpj_dv']}",
            'name': name, 'phone': ph, 'city': (city or None) and city[:80], 'uf': r['uf'],
            'address': address[:200] or None,
            'email': (r['correio_eletronico'] or '').lower()[:200] or None,
            'partners': soc.get(r['cnpj_basico'], []),
            'openedAt': f'{ini[:4]}-{ini[4:6]}-{ini[6:8]}' if len(ini) == 8 and ini.isdigit() else None,
            'capital': capital if capital is None or capital >= 0 else None,
            'size': PORTE.get(e[2] or ''),
        })
    print(f'Prontas para o Radar (telefone único): {len(leads)} ({time.time() - t0:.0f}s)')
    if DRY:
        print('Conferência apenas — nada foi enviado.')
        return

    secret = os.environ.get('RADAR_TICK_SECRET', '').strip().strip(chr(0xFEFF)).strip()  # PowerShell pode gravar BOM
    if not secret:
        raise SystemExit('Falta RADAR_TICK_SECRET.')
    created = 0
    url = f'{HUB}/api/leads/import' + (f'?ws={urllib.parse.quote(WS)}' if WS else '')
    for i in range(0, len(leads), 200):
        body = json.dumps({'leads': leads[i:i + 200]}).encode('utf-8')
        try:
            j = http_json(url, data=body, headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {secret}'}, timeout=120)
        except urllib.error.HTTPError as err:
            raise SystemExit(f'Lote {i // 200 + 1} recusado: HTTP {err.code}')
        if not j.get('ok'):
            raise SystemExit(f"Lote {i // 200 + 1} recusado: {j.get('error')}")
        created += j.get('created', 0)
    print(f'Enviadas {len(leads)} · novas na base: {created} · {time.time() - t0:.0f}s')


if __name__ == '__main__':
    import urllib.error
    import urllib.parse
    main()
