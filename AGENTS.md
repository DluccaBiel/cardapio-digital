# AGENTS.md — Undercut (Fase 1)

> Este arquivo vale para **toda sessão** de agente neste repositório. Leia antes de agir.

## 📋 Stack

- **Frontend/painel:** Next.js (App Router) + TypeScript + CSS (app/globals.css; tokens em packages/brand) — identidade **Undercut** (manual em `UNDERCUT/`): Preto Pista #0B0B0C, vermelho de destaque #B5121B/#D7141F, fontes Anton/Archivo/JetBrains Mono, visual "telemetria"; tabelas densas, rotas `/a/{workspace}/...`
- **Backend:** Route Handlers do Next.js (`app/api/v1/...`) + Supabase (service role só no servidor)
- **Banco:** Supabase (PostgreSQL 15+) + **RLS em todas as tabelas**
- **Storage:** Supabase Storage, bucket privado `menu-images`
- **Auth:** Supabase Auth (painel) + chaves de API com escopos (extensões)
- **Hospedagem:** Vercel (plano gratuito) + Supabase (plano gratuito)
- **Monorepo:** `apps/hub`, `apps/extensions/*`, `packages/api-types`, `supabase/migrations`, `docs`

## 📁 Estrutura

```text
├── apps/hub/               # App Next.js (Fase 1)
├── apps/extensions/        # Extensões Chrome MV3
├── packages/api-types/     # Tipos gerados a partir de docs/openapi.yaml
├── packages/brand/         # Fonte única da marca Undercut (nome, cores, logos) — ver packages/brand/README.md
├── supabase/migrations/    # 0001_init.sql, 0002_rls.sql, ...
├── docs/                   # Arquitetura (ver sumário abaixo)
├── AGENTS.md
└── .env.example            # ÚNICO arquivo de env versionado (placeholders)
```

## 🧩 Comandos

```bash
# Desenvolvimento
npm run dev            # sobe o hub em http://localhost:3000
npm run build          # build de produção
npm run lint           # eslint + tsc --noEmit
npm test               # vitest run tests (modo gratuito da análise + testes da extensão iFood)
npm run worker:install # dependências do robô local de Disparos WhatsApp (uma vez)
npm run worker:setup   # gera apps/whatsapp-worker/.env do projeto vinculado (o USUÁRIO roda; a chave não é exibida — agente não lê chaves)
npm run worker         # robô de Disparos (QR, pesquisa de leads, envios agendados) — ver apps/whatsapp-worker/README.md

# Banco / migrations (Supabase CLI como devDependency: npm i -D supabase; Docker Desktop necessário)
npx supabase start           # sobe o stack local (Postgres + API + Studio em http://127.0.0.1:54323)
npx supabase db reset        # recria o banco local (0001…0004 + seed.sql, com dados FICTÍCIOS)
npx supabase stop            # derruba o stack local
npx supabase db dump --local > backups/pre-migration_$(date +%F).sql   # SEMPRE antes de migrar produção

# Testes de banco (LOCAL apenas — nunca produção):
docker ps --format '{{.Names}}'                                     # descubra o container: supabase_db_<PASTA>
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/rls_isolation.sql   # 70 testes RLS (esperado 70/0)
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/rls_cross_link.sql  # 20 testes cross-link (20/0)
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/checks.sql          # higiene (0 problemas)
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/combos_ifood.sql    # 16 testes combos/iFood (16/0)
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/disparos_rls.sql    # Disparos WhatsApp: RLS/grants/constraints (falhas = 0)
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/sdr_rls.sql         # SDR WhatsApp: RLS/constraints (33/33)
docker exec -i supabase_db_CRMCARDAPIO psql -U postgres < supabase/tests/reports_rls.sql     # Relatórios nos grupos: RLS/grants/constraints (35/35)
# Relatórios (hub :3100 com NEXT_DIST_DIR=.next-e2e, META_GRAPH_BASE_URL=http://127.0.0.1:4590, META_ACCESS_TOKEN=e2e-token,
#   META_BUSINESS_ID=111111111111): node scripts/e2e-relatorios.mjs (32/32 — Meta e WhatsApp simulados; mensagem completa por objetivo, grupos, PNG, fila, agenda, robô)
#   ⚠ Windows + `next dev`: o next/og do Next 14.2 quebra (path.join em import.meta.url → "Invalid URL"); na Vercel (Linux) funciona.
#   Para testar o PNG localmente, ajuste temporariamente node_modules/next/dist/compiled/@vercel/og/index.node.js e RESTAURE depois.
# SDR WhatsApp (hub :3100 + Supabase local): node supabase/tests/api_sdr.mjs (32/32) · node supabase/tests/worker_sdr.mjs (17/17, WhatsApp simulado)
#   · node supabase/tests/api_sdr_ai.mjs (8/8, Claude simulado em :4591 — hub com ANTHROPIC_BASE_URL=http://127.0.0.1:4591) · node scripts/e2e-sdr-extension.mjs (17/17)
#   · LOCAL_API_URL/LOCAL_SERVICE_ROLE_KEY + npx vitest run tests/sdr-ai.test.ts (10/10; sem banco local os testes de integração pulam)
# API + painel + extensão (hub local em :3100 apontando para o Supabase local, envs só no processo):
#   node supabase/tests/api_menu.mjs (34/34) → node scripts/e2e-cardapio.mjs (9/9) → (apps/extensions/undercut-ifood) node scripts/e2e.mjs (15/15)
# Integração Meta (simulador local da Graph API/OAuth — nunca a Meta real; hub com NEXT_DIST_DIR=.next-e2e,
#   META_GRAPH_BASE_URL/META_DIALOG_BASE_URL=http://127.0.0.1:4590 e app/chave de teste; ver cabeçalho do script):
#   node scripts/e2e-meta.mjs (56/56) — conectar → portfólios → sincronizar → visão geral (status por cor) → cliente (métricas/campanhas ao vivo/criativos) → relatórios → desconectar; limpa o banco local ao final
# Smoke test HTTP (chaves descartáveis locais via env — NUNCA gravar em arquivos):
$s = npx supabase status -o env
$env:LOCAL_API_URL = (($s | Select-String '^API_URL=').Line -split '=',2)[1].Trim('"')
$env:LOCAL_ANON_KEY = (($s | Select-String '^ANON_KEY=').Line -split '=',2)[1].Trim('"')
$env:LOCAL_SERVICE_ROLE_KEY = (($s | Select-String '^SERVICE_ROLE_KEY=').Line -split '=',2)[1].Trim('"')
node supabase/tests/smoke.mjs    # 8 checks HTTP+RLS (esperado 8/8)
```

**Backup obrigatório:** antes de rodar qualquer migration em produção, gere `pg_dump`/`supabase db dump` ou snapshot no dashboard do Supabase. Teste as migrations primeiro em `supabase db reset` local.

## 🔐 Regras de segurança (obrigatório)

1. **Nunca commite `.env`** (ou `.env.local` etc.). Apenas `.env.example`, com placeholders. `.gitignore` cobre.
2. **Service role key só no servidor** (Route Handlers / Server Actions / cron). Nunca no frontend, na extensão ou em `NEXT_PUBLIC_*`.
3. **RLS ativo em todas as tabelas** — nunca desativar "por conveniência". Políticas em `supabase/migrations/0002_rls.sql`.
4. **Chaves de API só com hash** no banco (`api_keys.key_hash`); valor em claro exibido uma única vez na criação/rotação.
5. **If-Match obrigatório** em toda escrita da API pública (controle de edição concorrente). Sem ele → `428`.
6. **Validação de entrada** com Zod em toda rota; saída sanitizada; React escapa por padrão — `dangerouslySetInnerHTML` proibido sem sanitização explícita.
7. **Queries parametrizadas** (cliente Supabase). Zero SQL concatenado com entrada do usuário.
8. **Upload de imagens:** validar magic bytes, ≤ 5 MB, ≤ 4096px, converter para WebP, remover EXIF. Sem SVG.
9. **Webhooks de saída:** apenas HTTPS, proteção SSRF (bloquear faixas privadas), assinatura HMAC-SHA256.
10. **Segredos nunca em logs.** `audit_log` registra ações (ator, ação, entidade) — nunca valores sensíveis.
11. **LGPD:** campos pessoais marcados `[PII/LGPD]` no schema. Retenção: `audit_log.ip` 90 dias, demais audit 12 meses, `menu_image_history` 90 dias. Exclusão de workspace (`deleted_at` + job ≤ 30 dias) remove dados do Storage e tabelas em cascata. Ver `docs/fotos-e-historico.md` e `docs/decisoes-em-aberto.md`.

## 🗄️ Como criar uma migration

0. **Migrations são imutáveis após o primeiro `db push` em qualquer ambiente.** Correção é SEMPRE em nova migration (`0004_...sql`), nunca editando a antiga. (Antes de qualquer push, podem ser ajustadas — e foi o que fizemos com 0001/0002 na validação local.)
1. `npx supabase migration new <descricao_snake_case>`
2. Escreva o SQL: idempotente quando possível (`if not exists`, `on conflict do nothing`), sempre com `workspace_id` + índice, e RLS se for tabela nova.
3. Atualize `0002_rls.sql` (ou crie `0003_tenant_consistency.sql`/`000N_....sql` nos casos de alteração de FK/trigger) **no mesmo commit**.
4. Teste: `supabase db reset` local → roda todas as migrations do zero; depois `rls_isolation.sql`, `rls_cross_link.sql`, `checks.sql` e, se mexeu em policies/API, `smoke.mjs`.
5. Backup de produção → aplique (`supabase db push` ou `psql -f`) → confira `select tablename, rowsecurity from pg_tables where schemaname='public'`.

## 🧩 Como criar uma extensão

1. Crie `apps/extensions/<slug>/` com `manifest.json` MV3.
2. `host_permissions`: **somente** o domínio do hub (`https://seu-app.vercel.app/*`). Nunca hosts de terceiros.
3. `permissions`: mínimo necessário (`storage`); evite `<all_urls>` e `tabs` sem justificativa.
4. Chave de API em `chrome.storage.local`, entrada via options com campo senha; CORS do hub aceita `chrome-extension://<id>` (ver `docs/extensoes.md`).
5. Registre no catálogo: `INSERT INTO public.extensions (slug, name, description, homepage_url) VALUES (...)`.
6. Crie a chave no painel com **escopos mínimos**; teste `GET /api/v1/extensions/installs` e o `audit_log`.
7. README próprio da extensão com fluxo de conferência → aplicação → pausa → reversão.
8. Detalhes completos: `docs/extensoes.md`.

## 📚 Como documentar

- Toda decisão arquitetural vai para `docs/` — API em `api.md`/`openapi.yaml` (mantê-los **sincronizados**; o yaml é a fonte para `packages/api-types`).
- Decisões e riscos em aberto: `docs/decisoes-em-aberto.md` (máx. 8 itens, cada um com recomendação). Itens resolvidos migram para o documento temático com "Decidido em AAAA-MM-DD".
- Mudanças de contrato da API = nova versão (`/api/v2`) ou campo aditivo; nunca remover campo sem deprecation.
- Diagramas em ASCII dentro do markdown — sem ferramentas externas.

## 🚨 Ambiente de execução (OpenCode / Antigravity)

Você está rodando **no computador do usuário**, com acesso ao filesystem e ao shell da pasta do projeto. Portanto:

- Não peça para o usuário criar/mover/apagar arquivos manualmente — execute você.
- Só relate impedimento se for erro real de permissão, colando a mensagem exata e dizendo qual permissão liberar.
- Trabalhe **somente** dentro da pasta raiz do projeto.
- Se um comando falhar: leia o erro, corrija, tente de novo.

### Lições de 16/11/2026 (não repetir)

1. **Nunca rode `next build` (nem apague `.next`) com `npm run dev` ativo.** Os dois usam a mesma pasta `.next`; o dev server do usuário passa a responder 404. Antes: `netstat -ano | findstr :3001`. Se o dev estiver rodando, valide com `npx tsc --noEmit` + `npm test` e deixe o build para o preview da Vercel.
2. **Não deixe servidor em segundo plano na porta 3001** ao terminar: o `npm run dev` do usuário falha com `EADDRINUSE`. Teste e encerre (confira a linha de comando do processo antes de encerrar).
3. **Nada de credenciais no código do login** (nem “contas de atalho”). Tudo que está em componente `'use client'` vai para o JavaScript público. As contas `*@undercut.com` do seletor antigo nunca existiram no Supabase — login só com contas reais criadas em Authentication → Users.
4. **Código gerado por outra ferramenta (ex.: OpenCode) precisa passar em `npx tsc --noEmit` antes do commit.** Página do App Router exige `export default` e rota em `pasta/page.tsx` (não `[id].tsx`). Telas do painel leem dados com sessão/RLS (server component), nunca chamando `/api/v1/*` sem `X-API-Key`.

### Regras de segurança para operar no PC

1. **Apagar:** liste primeiro o que será apagado (`git status`/`ls`), depois apague. Nunca `rm -rf` fora da pasta do projeto, nem com caminho montado por variável sem verificar.
2. **Checkpoint antes de mudanças grandes:** `git init` (se faltar) e `git add -A && git commit -m "checkpoint: antes de <ação>"`.
3. **Nunca** `git push --force`, **nunca** altere configurações globais do sistema, **não instale nada globalmente sem avisar**.
4. **Nunca leia, exiba ou grave** senhas/tokens/chaves reais. Apenas placeholders em `.env.example`. `.env*` no `.gitignore` — confira antes do primeiro commit.
5. **Ao terminar**, mostre resumo curto: arquivos criados/alterados/apagados + comandos executados.

## 🎨 Fase visual (UI)

- Branch: `feat/ui-visual` (criada de `feat/ui-hub`; não mergeada). Telas em `components/hub/` e rotas `/a/[ws]/...`.
- Dados 100% fictícios em `lib/mock/` — nenhum cliente/valor real.
- Espelho público de demonstração: `/demo/...` **somente** com `NEXT_PUBLIC_DEMO_UI=1` (escopo Preview na Vercel; nunca Production). Sem a flag, o layout de `/demo` responde 404.
- Capturas de comparação: `docs/referencia/comparacao/` (01–11), script `scripts/capture-visual.mjs` (Playwright, viewport 1915×1030 + 1366×768 + 390px).
- Referências reais ficam em `imagens/` (gitignored, LGPD) — nunca commitar.
- “Fase visual concluída” em `docs/progresso-ui.md`; próximos passos = ligar Supabase por tela (Visão geral → Contas → Relatórios).

## 📲 Disparos WhatsApp (robô local)

- Menu **Disparos** = conexão **não oficial** por QR (Baileys) + agente de prospecção (OpenStreetMap, sem chave) + envios agendados.
- O WhatsApp exige processo sempre ligado → **não roda na Vercel**: `apps/whatsapp-worker` roda no PC do usuário (`npm run worker`), fala só com o Supabase (service role em `apps/whatsapp-worker/.env`, nunca commitado). Sessão em `apps/whatsapp-worker/auth/` (gitignored).
- Tabelas: `whatsapp_sessions` (painel só altera `desired_state` — grant por coluna), `prospect_searches` (fila de pesquisa executada pelo robô), `prospect_leads`, `broadcast_campaigns`, `broadcast_recipients` (migration `20261118120000_whatsapp_disparos.sql`).
- Proteções do número: intervalo aleatório ≥ 20 s, janela de horário/dias em America/Sao_Paulo, limite diário do número, "digitando…", opt-out por "SAIR", pausa após 5 falhas.
- Rede local do usuário: o Windows reserva 54212–54611 (Hyper-V) e o `supabase start` falha na 54322. Para testar local, troque as portas em `supabase/config.toml` temporariamente (ex.: 613xx — a faixa reservada muda após reiniciar; confira com `netsh interface ipv4 show excludedportrange protocol=tcp`) e **restaure antes do commit**.

## 🤖 SDR no WhatsApp (extensão + robô + IA)

- **Menu SDR → "SDR WhatsApp"** (`/a/{ws}/sdr/whatsapp`): funil (8 etapas, valor previsto), conversas (aprovar/editar sugestão da IA, enviar pelo robô, assumir conversa), configurações (IA, roteiro/preços/proibições, janela e limites, prospecção contínua por cidades, reuniões, cadências por etapa, respostas rápidas, Google Agenda).
- **Extensão** `apps/extensions/undercut-sdr` (WhatsApp Web, MV3, JS puro, Shadow DOM): ficha/funil do lead da conversa aberta, atalhos `#etapa`, respostas rápidas no campo (nunca envia sozinha), notas/lembretes, aprovação da IA. Login gera chave só `sdr:ler`/`sdr:escrever` (slug `undercut-sdr`, fora de `EXTENSION_SLUGS`/Platform — não é canal de loja).
- **Robô** (`apps/whatsapp-worker/src/sdr.mjs` + `ai-bridge.mjs`): só fala com LEADS (`prospect_leads`), ignora grupos/contatos pessoais; mensagens que nós iniciamos só na janela (`sdr_settings`, padrão seg–sáb 9h–20h, 50 novos/dia, intervalo 60–180 s, ritmo compartilhado com Disparos); respostas 24h; resposta sua pelo celular pausa a IA no lead; "SAIR" = opt-out. Cria a própria chave de API (sdr:*) a cada boot e chama `POST /api/v1/sdr/ai/reply` no hub (`HUB_URL`, padrão `https://undercuthub.vercel.app`).
- **IA** (`lib/sdr/ai.ts`): `claude-opus-5-5`, effort `low`, `fallbacks: 'default'`; ferramentas `get_free_slots`/`book_meeting` (Google Agenda + Meet), `update_lead`, `handoff`; máx. N respostas/lead/dia; recusa/dúvida/pedido de humano → `needs_human`. Precisa de `ANTHROPIC_API_KEY` em Production.
- **Google Agenda** (`lib/google/calendar.ts`): OAuth `/api/google/oauth/{start,callback}` (redirect fixo no endereço oficial em produção), refresh token criptografado com `META_TOKEN_KEY` em `google_tokens` (só service role). Env: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; no Google Cloud: Calendar API ligada, redirect `https://undercuthub.vercel.app/api/google/oauth/callback`, app **publicado** (em "teste" o Google derruba o token em 7 dias).
- Migrations: `20261120120000_sdr_whatsapp.sql`, `20261120130000_google_calendar.sql`.

## 📊 Relatórios nos grupos do WhatsApp

- **Menu Relatórios** (`/a/{ws}/relatorios`): status real do WhatsApp (conectar pelo QR aqui mesmo), **Gerador** com todas as contas Meta conectadas e prévia real de cada uma, **Histórico**, **Agendamentos** e **Modelos**.
- Métricas por **objetivo** (`lib/reports/blocks.ts`, puro): vendas → compras do PIXEL + faturamento/ROAS; mensagens → conversas iniciadas; perfil → visitas ao perfil; tráfego → visualizações da página; cadastros; engajamento; alcance. O tipo vem do objetivo + metas/destinos dos conjuntos. Conta com várias campanhas: **juntar** (um bloco por objetivo) ou **separar** (um por campanha) e escolher campanhas — salvo em `report_targets` junto com o **grupo do cliente**.
- Consulta à Meta: `lib/meta/reports.ts` (`fetchAccountReport`); montagem/mensagem/agenda: `lib/reports/format.ts`; geração/fila: `lib/reports/generate.ts`; PNG: `lib/reports/card.tsx` (next/og).
- Envio: o painel coloca em `reports` (`status = agendado`) com horários escalonados (intervalo aleatório; mínimo 20 s; presets 1–3 min / 2–5 min / 30–90 s). O **robô** (`apps/whatsapp-worker/src/reports.mjs`) lê os grupos (`groupFetchAllParticipating` → `whatsapp_groups`, quando o painel pede e a cada 6 h), executa agendamentos vencidos chamando `POST /api/v1/reports/run` e envia cada relatório no grupo (imagem PNG de `/api/v1/reports/{id}/card` + legenda). Ritmo compartilhado com Disparos/SDR.
- Migration: `20261122120000_reports_whatsapp.sql` (grupos, alvos, modelo, agendamentos, histórico; `ad_accounts` ganha `unique (workspace_id, id)`).

## 📡 WhatsApp via Evolution API (desde 29/11/2026 — substitui o robô em Relatórios e Disparos)

- O painel não depende mais do robô local para **Relatórios** e **Disparos**: fala por HTTP com uma **Evolution API** hospedada 24 h fora da Vercel (`EVOLUTION_API_URL`, `EVOLUTION_API_KEY` — só servidor). Guia: `docs/whatsapp-evolution.md`.
- **Gerar QR code** cria a instância (`undercut-<ws>`) e mostra o QR na hora; status é consultado AGORA (sem resposta → "Sem resposta", nunca "conectado" do banco); grupos só ao clicar em **Sincronizar grupos**.
- Envio: `lib/whatsapp/dispatch.ts` (agendamentos + fila de relatórios + disparos, reservas atômicas, ≥ 20 s entre mensagens). Roda com a tela aberta (a cada 30 s) e por `/api/cron/whatsapp` (agendador externo a cada 1 min com `Authorization: Bearer $CRON_SECRET` — Vercel Hobby só tem cron diário; NÃO pôr cron por minuto no `vercel.json`, o deploy falha). Webhook: `/api/whatsapp/webhook?token=` (QR, conexão, opt-out "SAIR").
- Sem migration: `worker_seen_at` = "última verificação real no servidor do WhatsApp". SDR WhatsApp ainda usa o robô.
- **Menu Disparos desativado (29/11/2026)**: `DISPAROS_ENABLED = false` em `lib/features.ts` — some do menu, `/disparos` redireciona para Relatórios, SDR não oferece "enviar para Disparos" e o ciclo não envia campanhas. A conexão do WhatsApp fica só em **Relatórios → Conexões**. Religar = trocar para `true`.

## 🎯 Radar de leads odontológicos (menu Prospecção, desde 30/11/2026)

- O radar **nunca fala com a clínica**: manda para o SEU Gmail uma ficha por vez (BANT, abertura para ligação e WhatsApp, botões Ligar/WhatsApp, "Marcar como atendido"). Ponte de e-mail: Apps Script `infra/fichas-leads` (`npm run fichas:configurar`; Vercel `LEADS_MAIL_URL`/`LEADS_MAIL_TOKEN`).
- Config própria em `sdr_settings.radar_*` (migration `20261130120000_lead_radar.sql`) — **não** usar `prospect_enabled` (liga o robô do SDR a mandar WhatsApp sozinho). Padrão: seg–sex 10h–18h, 30/dia (máx. 50 = cota do Gmail), espaçado (janela/limite). Começa desligado.
- Fila: `lib/leads/queue.ts` (`leadsTick`, chamado por `/api/cron/whatsapp`; reserva atômica `novo → na_fila`; pula telefones de clientes). Status: Na base → Ficha enviada → Atendido / Descartado. Link do e-mail: `/api/leads/{id}/atendido?s=<HMAC>` (GET confirma, POST marca).
- Fontes: Google Places (`GOOGLE_PLACES_API_KEY`, por região do DF/entorno, 1×/7 dias cada) e base aberta da Receita (`npm run radar:importar -- --conferir`; zips baixados pelo usuário em `infra/receita/dados/`, gitignored; envia a `/api/leads/import` com `CRON_TICK_SECRET`). Leads do radar não usam `prospect_searches`/`search_id`.
- **Sempre ligado, grátis, sem o PC** (desde 30/11/2026): gatilho do Apps Script `relogio()` a cada 5 min → `POST /api/cron/leads` (só o radar, rápido — a conta gratuita do Apps Script tem ~90 min/dia de execução). Base: GitHub Actions `.github/workflows/radar-receita.yml` (dia 20 + botão) roda `scripts/radar_receita.py` (DuckDB lê só as colunas da cópia mensal pública da Receita no Hugging Face — `cnpjaberto`/`andrelacerda23` `cnpj-dados-receita-brasil-AAAA-MM`) e envia a `/api/leads/import`. **Repositório público → log só com contagens.** Chave única do relógio: `UNDERCUT_TICK_` em `infra/fichas-leads/zz_token.js` = Vercel `CRON_TICK_SECRET` = GitHub secret `RADAR_TICK_SECRET` (`npm run radar:ligar`; depois Executar `ligarRelogio` no editor). Google Maps sem chave paga: não (raspagem viola os termos).
- **Contato exclusivo** (02/12/2026): cada pessoa recebe o próprio e-mail, sem telefone, com links HMAC por lead+e-mail+canal (`lib/leads/contact.ts`, `/api/leads/{id}/contato`). GET só mostra; o 1º POST reserva (`na_fila → contatado`, `qualification.contato_por/contato_canal/enviada_para`) e, desde 03/12 (rodízio), cada ficha vai para UMA pessoa (`nextRecipient`: quem recebeu menos no dia), que recebe a próxima na hora (respeita janela e limite diário). Publicar o Apps Script ANTES do hub (ação `equipe` + `messages`).
- **WhatsApp sempre ligado no PC** (06/12/2026, até a Oracle): `infra/evolution-local/manter-whatsapp.ps1` (vigia: Docker → Evolution → túnel; túnel novo = grava `EVOLUTION_API_URL` + redeploy; relógio do `/api/cron/whatsapp`), instalado como tarefa do Windows "Undercut WhatsApp" por `instalar-vigia.ps1` (o USUÁRIO roda). Log: `vigia.log`. No envio, `ensureOpen` (`lib/whatsapp/dispatch.ts`) religa a sessão salva sem QR.
- Relógio alternativo no PC: `iniciar-whatsapp.ps1` chama `/api/cron/whatsapp` a cada 1 min (usa a mesma chave do zz_token.js se existir).

## 🔑 Acessos e painel do cliente (02/12/2026)

- **Acessos** (Configurações → Acessos, só ADM = owner de workspace comum): cada pessoa ganha workspace próprio (`workspace_accesses`); link `/acesso/{token}` de uso único (só hash). Ver = `visualizador`; editar = `coordenador` (conecta o próprio Facebook). Menus em `lib/access-menus.ts`, conferidos no servidor (`getWorkspaceBySlug` + `x-uc-path` do middleware). Bloquear = sai de `members` + chaves revogadas. **Senha nunca é guardada/mostrada** (só a nova, gerada, uma vez).
- Clientes emprestados = cópia (`client_shares`/`account_shares`); token da Meta sempre por `lib/meta/tokens.ts` (nunca `workspaceTokens` direto: conta não emprestada não pode usar a conexão do ADM).
- **Painel** `/painel/{id.hmac}` (`lib/client-panel/`): público, cancelável, cache 10 min, próximos passos por regras. Trocar `META_TOKEN_KEY` invalida os links.
- Teste local: `node scripts/e2e-acessos.mjs` (39/39). Migration `20261202120000_accesses_and_panels.sql`.

## 💸 Abastecimento PIX (03/12/2026 — dinheiro real)

- Menu no lugar do SDR (`SDR_ENABLED=false` em `lib/features.ts`; dados e robô ficam). Só dono/coordenador; em workspace de acesso, só o **Gestor** (07/12/2026: modelo em Acessos = Visão geral + Contas + Abastecimento PIX + Relatórios, com "Ver e editar"; `pixAllowed` em `lib/access.ts`). O gestor conecta o próprio Facebook e o próprio WhatsApp (Relatórios → Conexões); o ADM entra por "Abrir workspace". Escrita só por service role.
- Fluxo: pedido (`aguardando_pix`) → Pix gerado na Meta e capturado (`recebido`) → **OK do usuário** → `agendado` → envio no grupo de `report_targets` (Evolution, ≥ 20 s). Conta, cliente e grupo são congelados e conferidos de novo (`lib/pix/rules.ts` `blockReason`). Falha **nunca** reenvia sozinha.
- O Pix da Meta costuma não trazer valor nem conta no código: o vínculo vem do número da conta lido na tela. Extensão `apps/extensions/undercut-pix` só lê (não gera/paga); API `/api/v1/pix/{queue,capture}`.
- **Pedido automático por dia da semana** (06/12/2026): regra da conta → "Pedir sozinho em dias da semana" (`pix_rules.daily_days`, null = todo dia; valor = `daily_amount` ou o valor fixo), criado a partir das 7h (São Paulo) por `ensureDaily` (tela e fila da extensão). Nada vem marcado por saldo baixo: a pessoa escolhe. Migration `20261206120000_pix_rule_days.sql`.
- Extensão v0.10.0: gera em janela **minimizada** (`awake.js`); só se falhar antes de gerar, repete numa janela à frente.
- **Extensão v0.11.0 (09/12/2026)**: sem botão flutuante/"Ensinar" (`gen.js` sem UI); relógio 30 s; conta sem código no pedido direto segue a tela na mesma rodada; rota por conta lembrada (`routes`); até 3 telas em paralelo; `retryAt` (3 min se nada foi gerado, 15 min se algo pode ter sido). Download público `/extensoes/undercut-pix.zip` (card "Instalar a extensão" na tela quando parada) — cada pessoa (ex.: gestor) usa o próprio login e Facebook. Testes: `scripts/test-pix-{fast,screen,auto,kick}.mjs`.
- **Extensão v0.19.0 (30/12/2026)**: UMA conta por vez (`SCREEN_PARALLEL = 1`; 3 janelas juntas travavam o PC e a Meta não mostrava o Pix). Conta que falhou escondida com "não mostrou o Pix em 2 min" vai 24 h para janela normal sem foco (`showAcct`, modo `calm`). Falha traz `[tela: …; Meta: nomes dos pedidos]` (sem códigos). `test-pix-screen.mjs` 17/17, `test-pix-fast.mjs` 8/8.
- **Extensão v0.18.0 (17/12/2026)**: SEMPRE gera um Pix novo — não lê nem reaproveita pendentes antigos (cliente que não pagou). Depois do "Avançar" lê o código na própria tela da Meta, na 2ª tela EBANX/dLocal (inclusive aba/janela nova aberta pela Meta: `tabs.onCreated` + `openerTabId`, `myChild`) ou na resposta das mutações de pagamento (nunca a lista de pendentes); confere CRC e valor do campo 54. Sem modo "só procurar" (`maybe` zerado): falha = Pix novo em 3 min. `scripts/test-pix-screen.mjs` 15/15 (rodar com `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1`, também o `test-pix-fast.mjs` 8/8).
- **Extensão v0.17.0 (16/12/2026)**: pendente "Data de vencimento indisponível" ignorado; pendente antigo que não abre o código (4 min) ou falha é descartado (`reuse` → `usedPay`) e em 30 s lê outro ou gera um novo, sem "pode ter gerado" (isso só para Pix recém-criado); no update limpa `maybe` igual a `reported`.
- **Extensão v0.16.0 (16/12/2026)**: Pix pendente com código JÁ usado em outro abastecimento (cliente não pagou o antigo) → capture 409 "já foi usado": marca o link (`usedPay`, 7 dias), avisa e em 30 s lê outro pendente ou gera um novo; aviso da tela do Pix não é apagado pela rodada (`reported`).
- **Extensão v0.15.0 (16/12/2026)**: link do Pix pendente da dLocal em `pay.dlocal.com` (antes só `facebook.dlocal.com`) — a extensão não rodava lá e o pedido parava em "lendo o código dele"; agora `*.dlocal.com`. Tela do Pix parada 4 min → fecha e avisa.
- **Extensão v0.14.0 (15/12/2026)**: o Pix criado pode levar segundos/minutos para aparecer nos pendentes: espera a linha "PIX: R$" do valor, recarrega e procura até 4 vezes depois do "Avançar"; pedido que "pode ter gerado" fica 3 h só procurando (storage `maybe`, `lookOnly`), nunca cria outro.
- **Extensão v0.13.0 (14/12/2026)**: a Meta passou a abrir a EBANX por link comum embrulhado em `l.facebook.com/l.php` (não `window.open`): o Pix era criado mas não lido. Agora links desembrulhados; antes de gerar, lê o Pix **pendente do mesmo valor** da conta (dados da página `PendingPaymentsCard` → `download_link`, ou menu "Mais opções") em vez de criar outro; sem resposta após "Avançar", recarrega e lê o pendente; "Pode ter gerado" repete em 15 min. `scripts/test-pix-screen.mjs` 12/12.
- **Extensão v0.12.0 (11/12/2026)**: Pix visto na tela é guardado pelo `screen.js` antes de fechar; janela espera 2 min depois do "Avançar"; o que pode ter criado Pix só repete após 1 h (aviso "Pode ter gerado um Pix"); falha na EBANX/dLocal avisa o Undercut (`pendingDone` com `failed`).
- Testes: `tests/pix.test.ts`, `node scripts/e2e-pix.mjs` (27/27, WhatsApp falso). Teste real só no grupo "Eu" (QR falso). Migration `20261203190000_pix_topups.sql`.

## 🚀 Onboard — campanhas Meta padronizadas (07/12/2026)

- Menu **Onboard** (`/a/{ws}/onboard`, no lugar de "Agenda"; `/agenda` redireciona). Só dono/coordenador. Fluxo: conta do cliente → tipo (Tráfego/Vendas/Engajamento) → modelo (**boas práticas** em `lib/campaigns/build.ts` `PRESETS`, ou **copiado** de uma campanha existente: objetivo, otimização, público sem públicos personalizados, chamada) → página/pixel/link/público → criativos (posts do Instagram ou imagem/vídeo enviados ao bucket privado `campaign-media`, link assinado) → orçamento.
- **Tudo nasce PAUSADO** (`lib/campaigns/meta.ts` `createCampaign`; falha no meio = apaga a campanha criada). Ativar é clique separado com confirmação (`activateAction`). Histórico em `campaign_launches`, modelos em `campaign_templates` (migration `20261207120000_campaign_onboard.sql`).
- Precisa do Facebook reconectado com `ads_management`, `pages_show_list`, `pages_read_engagement`, `instagram_basic` (em produção vêm da configuração de login da Meta — `META_LOGIN_CONFIG_ID` — editar lá antes). Para vender a outras empresas: Acesso Avançado + verificação da empresa no app da Meta.
- Testes: `tests/campaigns.test.ts` (Meta falsa).

## 📥 Leads dos anúncios (LP → grupo + Prospecção, 07/12/2026)

- A LP de saúde (`antigraviti-pied.vercel.app`, repositório `antigraviti-lp`) envia o formulário para `POST /api/lp/lead` (CORS só para `LP_LEADS_ORIGINS`, padrão a LP). A rota grava em `ad_leads` (migration `20261207150000_ad_leads.sql`) e manda a ficha completa no grupo da equipe pela Evolution (`inviteInfo` resolve o JID pelo link). O e-mail (Web3Forms) continua como reserva.
- Env (Vercel do hub): `LP_LEADS_WORKSPACE` (slug do workspace com o WhatsApp conectado) e `LP_LEADS_GROUP` (link de convite, código ou JID). O número conectado precisa estar no grupo.
- Separado de `prospect_leads` de propósito: radar e SDR não podem chamar quem veio do anúncio sozinhos. Menu **Prospecção** → abas **Leads dos anúncios** (recarrega a cada 20 s) e **Prospecção fria**.
- Mesmo telefone em 30 min = atualiza, não avisa de novo; freio de 40 leads/10 min; isca `site` contra robôs. Testes: `tests/ad-leads.test.ts`, `tests/ad-leads-route.test.ts`.
- Pixel/GA4 da LP: Vercel do projeto da LP `LP_PIXEL_ID`/`LP_GA4_ID` (lidos por `/api/lp?cfg=1`, só depois do aceite de cookies).
- **CRM → Meta** (08/12/2026, `lib/leads/meta-crm.ts`): cada etapa vira evento da API de Conversões no dataset (`Lead`, `Lead qualificado` = lead A, `Em contato`, `Reunião marcada`, `Cliente`; descartado não envia). `action_source=system_generated`, `custom_data.event_source=crm`, `lead_event_source=Undercut`, `event_id = lead:etapa` (sem duplicar). Telefone/nome/cidade só em SHA-256; fbc do `fbclid` (ou `fbc`/`fbp` se a LP mandar em `origem`). Env (servidor): `META_CAPI_DATASET_ID`, `META_CAPI_TOKEN`, opcional `META_CAPI_TEST_CODE`. Registro em `audit_log` (`ad_lead.meta_crm`, só nomes de eventos) e faixa de status na aba. Sem migration. Testes: `tests/meta-crm.test.ts`.

## 🗺️ Roadmap

`docs/roadmap-fase-1.md` — ordem de implementação da Fase 1 com critério de pronto. Fases futuras (cardápio público/pedidos, Meta Ads, relatórios, WhatsApp) ficam fora do escopo atual.

## 🚀 Deploy (Vercel)

Fluxo padrão (nunca pular o preview):

1. **Branch de release** (`release/undercut-vX.Y`) aponta para a branch mais avançada (`feat/*`).
2. **Preview**: `git push -u origin release/undercut-vX.Y` → a Vercel cria um deployment de preview (protegido por login Vercel, por design).
   - Verifique: `/login` renderiza a marca (título "Undercut — ..."), build `Ready`.
   - Descobrir URL/status: `npx vercel ls orvia` · detalhes: `npx vercel inspect <url> --wait`.
3. **Produção** (somente com preview aprovado): `git switch master && git merge --no-ff release/undercut-vX.Y -m "merge: release → master" && git push origin master` → a Vercel gera o deployment de produção (`https://undercuthub.vercel.app` + aliases legados).
4. **Verificação pós-deploy**: `GET /login` → 200 com título "Undercut"; logo/favicon em `/brand/*` e `/icon.svg`; `/dashboard` → 307/redirect para `/login` sem sessão.

### Rollback

- LP fa65620 (16/12/2026, só a LP — rollback: 6d0a6cf): **versão `S2` = S1 + autoridade** (referências: Alpha, ZX Lab, V4): faixa no topo, "Assessoria de marketing para a saúde" no cabeçalho, números REAIS do painel no topo (+50 negócios atendidos, 40+ contas acompanhadas, R$ 350 mil+ investidos nas contas acompanhadas — contados em produção em 16/12, só leitura; atualizar se mudarem), "Antes e depois", "Resultado não é opinião. É número.", seção "Tecnologia própria" (painel/relatório de EXEMPLO, marcado ilustrativo), fechamento "não precisa de mais um post bonito", WhatsApp flutuante no computador (`CliqueWhatsApp` `whatsapp_flutuante`). Quiz, pixel e métricas iguais.
- LP 6d0a6cf (16/12/2026, só a LP — rollback: 819e1ec): **LP de saúde em geral, versão `S1`** (fim do teste A/B): título "Sua agenda tem horário vazio?", 1ª pergunta = 8 áreas com ícones na 1ª tela (valor vai em `procedimento`; "Ainda não tenho clínica" = C), faturamento/verba/prazo iguais ao `classifyLead`; botão "Prefiro falar agora no WhatsApp" (`CliqueWhatsApp` → Contact); áreas no fim da página respondem a 1ª pergunta; 3D = cruz na raiz, dente em `/facetas`, gota em `/estetica`. O hub só manda `versao` à API de Conversões se for A/B (o pixel leva `S1`). Repositório local da LP sumiu: clonar `DluccaBiel/antigravity.ia`, branch `feat/lp-saude`, publicar com `git push origin feat/lp-saude feat/lp-saude:main`.
- LP 38dc5ca (11/12/2026, só a LP): **enviar o formulário = consentimento** (aviso `#aceite` abaixo do botão); o pixel liga no envio para TODOS que preenchem (aceitou, recusou ou ignorou o aviso de cookies) → Lead/LeadQualificado pelo navegador + servidor. Quem só visita continua sem pixel sem aceite. Falta política de privacidade com link na LP.
- Produção atual (30/12/2026, release/undercut-v0.58 — extensão PIX v0.19.0: uma conta por vez, conta que trava escondida vai para janela normal sem foco, falha com diagnóstico; `test-pix-screen.mjs` 17/17): `https://orvia-hh4yvpc7b-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, produção mais recente antes da v0.58, 30/12/2026): `https://orvia-p76ryxj2x-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (17/12/2026, release/undercut-v0.57 — extensão PIX v0.18.0: sempre gera Pix novo (sem reaproveitar pendentes), lê o código na tela da Meta, na 2ª tela ou em aba nova aberta pela Meta; falha = Pix novo em 3 min; `scripts/test-pix-screen.mjs` 15/15): `https://orvia-po4318866-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, produção mais recente antes da v0.57, 17/12/2026): `https://orvia-fqajy0ham-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (16/12/2026, release/undercut-v0.56 — extensão PIX v0.17.0: ignora pendente "Data de vencimento indisponível"; pendente antigo que não abre o código é descartado e gera Pix novo em 30 s; `scripts/test-pix-screen.mjs` 21/21): `https://orvia-jks5djnvd-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 16/12/2026, release/undercut-v0.55 — extensão PIX v0.16.0: Pix pendente com código já usado em outro abastecimento é marcado (`usedPay`) e trocado por outro pendente ou um Pix novo em 30 s; aviso da tela do Pix não é sobrescrito; `scripts/test-pix-screen.mjs` 19/19): `https://orvia-9ybasned6-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 16/12/2026, release/undercut-v0.54 — extensão PIX v0.15.0: Pix pendente da dLocal agora vem em `pay.dlocal.com` (código num campo) — vale `*.dlocal.com` no manifest/hook/screen/background; tela EBANX/dLocal espera até 3 min; tela do Pix sem resposta em 4 min = fecha, avisa o Undercut e procura o pendente de novo em 3 min (`stalePending`); zip em `/extensoes/undercut-pix.zip`; `scripts/test-pix-screen.mjs` 17/17): `https://orvia-hl39cfqxh-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 16/12/2026, release/undercut-v0.53 — botão **"Ativar WhatsApp"** em Relatórios (`lib/whatsapp/activate.ts`, `whatsappActivateAction`): religa com a sessão salva sem QR; servidor sem resposta ou preso em "conectando" → pedido `whatsapp.activate_requested` no `audit_log`, devolvido por `/api/cron/whatsapp` como `activateRequestedAt`, e o vigia do PC religa túnel/Evolution e faz o redeploy; QR só se o celular desvinculou. Vigia (`manter-whatsapp.ps1`) não trava mais: HTTP com prazo (HttpClient + Wait), docker com limite, Evolution lenta (até 25 s) não conta como parada, túnel em HTTP/2 por `conhost --headless` (sem abas), teste do túnel pelo DNS 1.1.1.1, túnel novo no máx. a cada 5 min, `vigia.beat` + cópia nova assume vigia travado; tarefa com `conhost --headless` e `MultipleInstances Parallel` (`instalar-vigia.ps1`). Não deixar `tail -F` aberto no `vigia.log` (bloqueia a escrita): `https://orvia-m6cxqb09s-gabrieldluccaoliveira-4662s-projects.vercel.app` (o vigia republica com o túnel novo). Sem migration.
- Anterior (rollback, 15/12/2026, release/undercut-v0.52 — página do cliente: painel "ROAS estimado por conversas · expectativa" nas campanhas de conversa (mensagens/engajamento com WhatsApp/Direct): custo por conversa real + cenários cauteloso/provável/otimista por ticket médio e taxa de fechamento (salvos por cliente no navegador), ponto de empate; `estimateConversationRoas` em `lib/reports/campaign-results.ts`): `https://orvia-cp8y5l3mz-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 15/12/2026, release/undercut-v0.51 — criativos do cliente sempre carregam: leitura por GET `/a/{ws}/clientes/{id}/dados?kind=metrics|structure|status` (em paralelo, sem fila atrás do Sincronizar), prazo de 60 s por conta e 100 s na tela com "Tentar de novo"; lista leve de anúncios + detalhes (imagem original/link) só dos ativos ou com gasto, máx. 150, pela lista `/{act}/ads` filtrada por `ad.id` — a Meta recusa `?ids=` desde 12/2026. Conferido: 33/33 clientes ok, ≤ 11 s): `https://orvia-8kajbi1gu-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 15/12/2026, release/undercut-v0.50 — extensão PIX v0.14.0 (espera o Pix criado aparecer nos pendentes, recarrega até 4x, pedido duvidoso só procura por 3 h) e tag "Enviado hoje" no Abastecimento PIX (`PixAccount.sentToday`; conta travada no dia)): `https://orvia-1ob2oqgpw-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 15/12/2026, release/undercut-v0.49 — criativos em alta (miniatura 1080 px pelo nó do criativo) com "Ver anúncio"/"Gerenciador"; leituras da Meta com memória de 90 s no servidor (`lib/meta/insights.ts`) e métricas/criativos do cliente carregados juntos com cache de 10 min no navegador; período do cliente cabe no celular; topo sem "Extensões offline"/tagline; painel "Encerram em breve" no topo da Visão geral; PIX: contas zeradas (`suggest().level`), filtros, marcar zeradas/saldo baixo, cancelar vários, botões redondos, status ao vivo por pedido): `https://orvia-cdzv8t6k1-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, v0.48 republicada): `https://orvia-fcs8n7y3g-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (14/12/2026, release/undercut-v0.48 — extensão PIX v0.13.0: EBANX por link `l.facebook.com`, Pix pendente do mesmo valor reaproveitado; zip em `/extensoes/undercut-pix.zip`): `https://orvia-656jgttui-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 14/12/2026, release/undercut-v0.47 — acesso "Ver e editar" sem Facebook próprio: "Buscar contas da BM" traz TODAS as contas do portfólio do ADM pela conexão dele (`syncPortfolioFromParent` em `lib/accesses.ts`, via `account_shares`), sem acompanhar e sem cliente; a pessoa escolhe as que cuida. Motivo: o app da Meta "System" está Não publicado e só deixa logar quem tem função no app): `https://orvia-5btjfbzrd-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 11/12/2026, release/undercut-v0.46 — versão do teste A/B da LP (`origem.versao` A/B) guardada no lead e enviada à API de Conversões em `custom_data.versao`): `https://orvia-myg9je9wy-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration. LP 819e1ec: celular com dente 3D menor (120 px, sem etiquetas; some só em tela com altura ≤ 620 px) e a 1ª pergunta com as respostas na 1ª tela; **teste A/B** da 1ª tela (`localStorage uc_ab1`, `?v=a|b` força; B = "Pedem o preço… e somem?", prova R$ 0,29, 1ª resposta piscando, sem faixa vermelha); todo evento do pixel leva `versao`; novos `RespondeuPergunta` (pergunta 1–4), `AbriuContato`, `ComecouPreencher`; antes do consentimento os eventos ficam numa fila da visita e só vão se aceitar cookies ou enviar o formulário. Comparar: `lp_visits.events` tem `versão` A/B por visita.
- Anterior (rollback, 11/12/2026, release/undercut-v0.45 — extensão PIX v0.12.0: Pix da tela guardado antes de fechar, espera após Avançar, sem Pix repetido (1 h), falha da EBANX/dLocal avisa o Undercut; zip em `/extensoes/undercut-pix.zip`): `https://orvia-mtvo8hfpu-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 11/12/2026, release/undercut-v0.44 — fbclid/gclid/fbc/fbp até 1000 caracteres na LP e no hub (cortados em 200, a Meta não ligava o lead ao clique); vigia acha o Docker Desktop em `%LOCALAPPDATA%\Programs\DockerDesktop`; LP 36498f2. Publicar o hub ANTES da LP quando mudar limites do `adLeadSchema`): `https://orvia-ectto7rff-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 10/12/2026, release/undercut-v0.43 — todo lead do cronômetro vai também como "Lead qualificado" (pixel `LeadQualificado` + servidor, eventID `<eid>:LeadQualificado`); API de Conversões ligada (`META_CAPI_TOKEN` + `META_CAPI_DATASET_ID` em Production); LP 5851dc9): `https://orvia-l1dq1k19r-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 10/12/2026, release/undercut-v0.42 — Lead da LP pela API de Conversões como evento de site com o MESMO event_id do pixel (`eid` gerado na LP, `fbq(...,{eventID})`), deduplicado; `cookies=nao` = nada vai para a Meta (`refusedTracking`); LP `antigraviti-lp` f1c6a57 em `main`): `https://orvia-7qwvxsj7l-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 10/12/2026, release/undercut-v0.41 — plano B: ficha que não chegou ao grupo vai na hora por e-mail (ponte do Gmail, `emailLead` em `lib/leads/ad-leads-send.ts`) para dono + equipe; marca " · E-mail enviado" no `notify_error`, o relógio repete o e-mail se ele falhou): `https://orvia-hdt56erku-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 10/12/2026, release/undercut-v0.40 — ficha de lead da LP que não chegou ao grupo (WhatsApp fora) é reenviada por `/api/cron/whatsapp` e `/api/cron/leads` até 48 h (`retryUndelivered` em `lib/leads/ad-leads-send.ts`); causa: vigia do PC encerrado em 09/12 sem religar — tarefa "Undercut WhatsApp" ganhou o gatilho de 5 em 5 min): `https://orvia-6ikfz4i13-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 09/12/2026, release/undercut-v0.39 — extensão PIX v0.11.0 sem botão (download `/extensoes/undercut-pix.zip` + card de instalação na tela) e textos do painel: plurais certos (`pl` em `lib/format.ts`), papel em português, sem selo DEV/versão em produção): `https://orvia-jsrwv4pmp-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 09/12/2026, release/undercut-v0.38 — Configurações do workspace de acesso só com Visão geral (com "Salvar nome"), Clientes e Integrações; `renameWorkspaceAction`): `https://orvia-p3evfnmq8-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 09/12/2026, release/undercut-v0.37 — CRM → Meta pela API de Conversões (liga com `META_CAPI_DATASET_ID`/`META_CAPI_TOKEN`) e workspace de acesso mostra só os menus liberados também para o ADM): `https://orvia-83jexrat6-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 08/12/2026, release/undercut-v0.36 — ficha do grupo pede "Chame em até 1 minuto" para leads A, B e C; a LP trava com cronômetro de 1 min e não abre o WhatsApp): `https://orvia-k4fwe38xv-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 07/12/2026, release/undercut-v0.35 — objetivo "Vendas" com destino WhatsApp/otimizado para conversas = Mensagens (`classifyCampaign`), e "vendas" sem compra/visita ao site com 3+ conversas = Mensagens (`refineKind` em `lib/reports/blocks.ts`); vale para Visão geral, cliente e relatórios): `https://orvia-2g6mw3ssm-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, v0.34): `https://orvia-dufhohjyi-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (07/12/2026, release/undercut-v0.34 — métricas por objetivo: página do cliente com "Resultados por objetivo" (só os tipos rodados; sem vendas, o destaque vira o resultado principal), Visão geral com custo por resultado de cada objetivo e "não roda vendas"): `https://orvia-m9hxkzoaf-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, v0.33): `https://orvia-r1508i03g-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (07/12/2026, release/undercut-v0.33 — leitura fiel da Meta: repete em limite de chamadas, métricas paginadas e no fuso da conta, contas com pagamento pendente também lidas; falha mantém a última leitura + `sync_error`; telas mostram "Sem dados no período"/"Erro ao ler a Meta"): `https://orvia-i3kjppua1-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration. Obs.: `master` estava em outro worktree; o merge foi feito com `git commit-tree` + push fast-forward.
- Anterior (rollback, v0.32 em produção antes do v0.33): `https://orvia-phkucqwuv-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (07/12/2026, release/undercut-v0.32 — leads dos anúncios em A/B/C: pontos 0–9 de porte (faturamento) + verba + prazo, calculados no servidor (`classifyLead` em `lib/leads/ad-leads.ts`); A = 6+ com verba ≥ R$ 1 mil, prazo até 30 dias e faturamento > R$ 20 mil; C = até 3, sem verba, só pesquisando ou sem clínica; a LP manda todo mundo ao WhatsApp no fim): `https://orvia-p4hy3kbi0-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261207200000_ad_leads_abc.sql` aplicada SÓ ela (`db query -f` + `migration repair`) após backup `%USERPROFILE%/undercut-backups/pre-ad-leads-abc_2026-12-07_1926_{schema,data}.sql`; 60/60 tabelas com RLS. Env `LP_LEADS_ORIGINS` = antigraviti-pied + undercut-lp. Rollback do código exige voltar a constraint para quente/morno.
- Anterior (rollback, 07/12/2026, release/undercut-v0.31 — leads dos anúncios: LP grava em `ad_leads`, ficha no grupo do WhatsApp e aba em Prospecção): `https://orvia-mjx8xdzsr-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261207150000_ad_leads.sql` aplicada SÓ ela (`db query -f` + `migration repair`) após backup `%USERPROFILE%/undercut-backups/pre-ad-leads_2026-12-07_1827_{schema,data}.sql`; 60/60 tabelas com RLS. Env `LP_LEADS_WORKSPACE`/`LP_LEADS_GROUP` em Production. Rollback do código é seguro (tabela nova fica sem uso).
- Anterior (rollback, 07/12/2026, release/undercut-v0.30 — Acessos: modelo Gestor com Visão geral, Contas, Abastecimento PIX e Relatórios no workspace dele): `https://orvia-mny493ah8-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 07/12/2026, release/undercut-v0.29 — Pix: um abastecimento por conta por dia, trava de 20 s entre envios mesmo com rodadas simultâneas; extensão PIX v0.10.1 avisa na hora a falta de permissão de pagamento e espera no máx. 2 min): `https://orvia-2p1q22mtf-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, v0.28 republicada pelo vigia em 07/12 08:45): `https://orvia-3npf914fv-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (06/12/2026, release/undercut-v0.28 — menu Onboard: campanhas Meta padronizadas, sempre pausadas): `https://orvia-6m135tuf9-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261207120000_campaign_onboard.sql` aplicada após backup `%USERPROFILE%/undercut-backups/pre-onboard_2026-12-06_2015_{schema,data}.sql`; 59/59 tabelas com RLS. Rollback do código é seguro (tabelas novas ficam sem uso).
- Anterior (rollback, 06/12/2026, release/undercut-v0.27 — envio religa a sessão salva do WhatsApp sem QR (`ensureOpen`); vigia `manter-whatsapp.ps1` no PC): `https://orvia-3houymu4k-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration. Obs.: o vigia faz `vercel redeploy` de produção sozinho quando o túnel muda — o deployment de produção mais recente pode ser um desses (mesmo código).
- Anterior (rollback, v0.26 republicada pelo vigia com o túnel novo em 06/12 19:44): `https://orvia-kttocpr1p-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (06/12/2026, release/undercut-v0.26 — Pix: pedido automático por dias da semana com valor fixo, nada pré-marcado por saldo baixo; extensão PIX v0.10.0 gera em janela minimizada): `https://orvia-bed0q5bw9-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261206120000_pix_rule_days.sql` aplicada após backup `%USERPROFILE%/undercut-backups/pre-pix-days_2026-12-06_1925_{schema,data}.sql`; 57/57 tabelas com RLS.
- Anterior (rollback, 06/12/2026, release/undercut-v0.25 — envio do Pix continua no servidor após o OK (`waitUntil`), extensão PIX v0.9.0 mostra no painel por que não gerou (`/api/v1/pix/report`), kit `infra/evolution-oracle/` para o WhatsApp 24 h na Oracle): `https://orvia-j454n9bb0-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, 06/12/2026, release/undercut-v0.24 — Abastecimento PIX com status ao vivo, porcentagem, assistente (regras; IA com ANTHROPIC_API_KEY) e "Gerar pelo celular"; luzes 8px piscando também com reduzir animações): `https://orvia-mqjvtyj69-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration. `node scripts/e2e-pix.mjs` 34/34.
- Anterior (rollback, 04/12/2026, release/undercut-v0.23 — Pix aceita recebedor DLOCAL/EBANX; extensão PIX v0.7.0 gera pela tela nas contas da dLocal): `https://orvia-2x8kfkqht-gabrieldluccaoliveira-4662s-projects.vercel.app`. Sem migration.
- Anterior (rollback, v0.22 republicada em 04/12 10:09): `https://orvia-7d2oouzsm-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (04/12/2026, release/undercut-v0.22 — Abastecimento PIX, 30 dias, luzes): `https://orvia-m3fbxfe0y-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261203190000_pix_topups.sql` aplicada após backup `%USERPROFILE%/undercut-backups/pre-pix_2026-12-04_0000_{schema,data}.sql`; 57/57 tabelas com RLS.
- Anterior (03/12/2026, release/undercut-v0.21 — Radar em rodízio, limite 48/dia): `https://orvia-klcpyeqkq-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- Anterior (02/12/2026, release/undercut-v0.20 — acessos criados pelo ADM e painel do cliente): `https://orvia-hjducd2sj-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261202120000_accesses_and_panels.sql` aplicada após backup `%USERPROFILE%/undercut-backups/pre-acessos_2026-12-02_1225_{schema,data}.sql`; 52/52 tabelas com RLS.
- Anterior (02/12/2026, release/undercut-v0.19 — Radar com contato exclusivo por e-mail; Apps Script @6): `https://orvia-451508dv1-gabrieldluccaoliveira-4662s-projects.vercel.app`. Rollback seguro: o Apps Script @6 ainda aceita o formato antigo.
- Anterior (01/12/2026, release/undercut-v0.18 — Visão geral: coluna Ticket médio, correção manual Pix/cartão (`ad_accounts.funding_override`, a sincronização não sobrescreve) e Resultados por campanha conforme o objetivo (`ad_accounts.campaign_results`, `lib/reports/campaign-results.ts`; gerenciador do cliente com Objetivo/Resultado/Custo por resultado)): `https://orvia-yqt3m3aqx-gabrieldluccaoliveira-4662s-projects.vercel.app`. Migration `20261201120000_funding_override_campaign_results.sql` aplicada após backup `%USERPROFILE%/undercut-backups/pre-campaign-results_2026-12-01_1751_{schema,data}.sql`; 48/48 tabelas com RLS. Anterior (rollback, v0.17.3 — contagem completa do Radar): `https://orvia-h724gmynk-gabrieldluccaoliveira-4662s-projects.vercel.app`. Antes (30/11/2026, release/undercut-v0.17.2 — Radar sempre ligado: Apps Script a cada 5 min + Receita mensal no GitHub Actions; fichas para o dono + equipe fixa em `zz_token.js`): `https://orvia-amiw53a4h-gabrieldluccaoliveira-4662s-projects.vercel.app`. Anterior (rollback, v0.17): `https://orvia-8zzjyvly3-gabrieldluccaoliveira-4662s-projects.vercel.app`; v0.16.7: `https://orvia-30dfuvd6c-gabrieldluccaoliveira-4662s-projects.vercel.app`. Cota do Gmail (50/dia) conta por destinatário: com 2 pessoas, máx. ~24 fichas/dia.
- **30/11/2026**: aplicada SÓ `20261130120000_lead_radar.sql` após backup `%USERPROFILE%/undercut-backups/pre-radar_2026-11-30_2201_{schema,data}.sql`; 48/48 tabelas com RLS. **Ainda NÃO aplicadas** em produção: `20261125120000_colaborador_role.sql`, `20261125120100_member_invites.sql`, `20261125120200_rename_extensions_undercut.sql` (mexem em RLS/slugs das extensões — decidir antes; agora exigem `db push --include-all`). A CLI falha ao ler o `.env.local`: rode-a a partir de uma cópia da pasta `supabase/` (com `.temp/`).
- Antes (29/11/2026, release/undercut-v0.16 — WhatsApp via Evolution API em Relatórios e Disparos; login por chave só em dev): `https://orvia-2gcilhxkk-gabrieldluccaoliveira-4662s-projects.vercel.app`. Anterior (rollback): `https://orvia-fprdp9mhp-gabrieldluccaoliveira-4662s-projects.vercel.app`. Pendente: hospedar a Evolution e cadastrar `EVOLUTION_API_URL`/`EVOLUTION_API_KEY` na Vercel + agendador externo do `/api/cron/whatsapp` (ver `docs/whatsapp-evolution.md`).
- Antes (20/11/2026, release/undercut-v0.13 — SDR WhatsApp: extensão, robô, IA 24h, Google Agenda, menu SDR WhatsApp): `https://orvia-rjeafjwzz-gabrieldluccaoliveira-4662s-projects.vercel.app`. Anterior (rollback, v0.12 Visão geral acompanhadas/Pix x cartão): `https://orvia-hakb4t8d8-gabrieldluccaoliveira-4662s-projects.vercel.app`; v0.11.1: `https://orvia-7ms2ufrx0-gabrieldluccaoliveira-4662s-projects.vercel.app`.
- **App da Meta em uso**: "System" (ID 1495761092432893, portfólio BM 01, tipo Login do Facebook para Empresas). Em 18/11/2026: URI de redirecionamento `https://undercuthub.vercel.app/api/meta/oauth/callback` cadastrado (salvar MANUALMENTE — o auto-salvar não grava a lista), plataforma Site e configuração de login "Undercut" (ID 3011809992522711, token de usuário, `ads_read` + `business_management`) → `META_LOGIN_CONFIG_ID` na Vercel.
- Deployment de produção mais antigo (registrado em 04/11/2026): `dpl_9Fj52z3X72xZfQ5pFsBLUi5WFm4c` (alias `https://nextjs-cardapio-jxjyn9mto-gabrieldluccaoliveira-4662s-projects.vercel.app`).
- Para reverter: `npx vercel rollback <url-do-deployment-anterior>` (ou promova o deployment anterior no painel da Vercel → Deployments → Promote). Depois reverta o `master` (`git revert`/`git switch master` e re-push) para manter o histórico de acordo.
- **NUNCA** `git push --force`, apagar deployments ou renomear o projeto/domínio sem decisão explícita.
- **Banco remoto**: 0001–0003 (schema Undercut + RLS + FK composta) aplicadas em produção (projeto AnjimBanco/zzdiefephohlyicgexkv) em 05/11/2026, após backup (`db dump --remote`, dump em disco local, fora do repo). **Migrations futuras**: apenas via `supabase db push` com backup prévio + janela; desenvolvimento primeiro (`supabase db reset`).
- **16/11/2026**: 0004–0008 já estavam no remoto; aplicadas 0009 (catálogo Undercut), 0010 (FlyTo) e 20261116152908 (`clients.niche`/`website`; clientes existentes ficaram `niche='food'`). Backup antes/depois em `%USERPROFILE%/undercut-backups/` (`pre-migration_2026-11-16_*.sql`, `post-migration_2026-11-16_schema.sql`). Verificado: 26/26 tabelas com RLS. Em modo agente a CLI exige `db push --yes` — só com confirmação explícita do usuário. Mais tarde no mesmo dia: aplicada `20261116210000_meta_integrations.sql` (backup `pre-meta-integrations_2026-11-16_*.sql`); 29/29 tabelas com RLS. `META_TOKEN_KEY` gerada aleatória e cadastrada na Vercel (Production + Preview) sem exibir o valor. Consultas de leitura em produção: `npx supabase db query --linked --read-only "<sql>"`.
- **18/11/2026**: aplicada `20261118120000_whatsapp_disparos.sql` (Disparos WhatsApp) após backup `%USERPROFILE%/undercut-backups/pre-disparos_2026-11-18_1118_{schema,data}.sql`. Verificado: 34/34 tabelas com RLS; `authenticated` só altera `whatsapp_sessions.desired_state`. Preview `release/undercut-v0.11` (Disparos + correção do redirect da Meta): `https://orvia-93jqyv047-gabrieldluccaoliveira-4662s-projects.vercel.app` — promovido a produção em 18/11/2026.
- **19/11/2026**: aplicada `20261119120000_ad_accounts_funding_sales.sql` (funding_kind Pix/cartão, unbilled_amount, spend_cap, account_status_code, sales_*_month) após backup `%USERPROFILE%/undercut-backups/pre-funding-sales_2026-11-19_1249_{schema,data}.sql`. Verificado: 34/34 tabelas com RLS; 7 colunas novas. Saldo: cartão em dia NÃO é devedor (vai para unbilled_amount); devedor só com account_status 3/9.
- **20/11/2026**: aplicadas `20261120120000_sdr_whatsapp.sql` e `20261120130000_google_calendar.sql` após backup `%USERPROFILE%/undercut-backups/pre-sdr-whatsapp_2026-11-20_1229_{schema,data}.sql`. Verificado: 43/43 tabelas com RLS; `google_tokens` sem acesso para `authenticated`; extensão `undercut-sdr` no catálogo. Pendente na Vercel (Production): `ANTHROPIC_API_KEY` (IA do SDR), `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (Agenda) e `META_LOGIN_CONFIG_ID`.

### Variáveis de ambiente na Vercel (nomes, nunca valores)

Usadas pelo app (Preview e Production têm cópia, configuradas em 04/11/2026):
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (públicas, client-side)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (secret, **somente servidor**: server actions/admin)
- `SUPABASE_JWKS_URL` (secret, hoje Production e Preview; reservada para auth futura)
- `META_APP_ID` (id do app da Meta), `META_APP_SECRET` (secret) e `META_TOKEN_KEY` (secret, 32 bytes base64 — chave AES-256-GCM dos tokens) — **Configurações → Integrações → Conectar com o Facebook** (OAuth, vários portfólios; `lib/meta/api.ts`, `lib/meta/sync.ts`, migration `20261116210000_meta_integrations.sql`). No app da Meta: produto “Login do Facebook”, URL de redirecionamento `https://undercuthub.vercel.app/api/meta/oauth/callback`, permissões `ads_read` + `business_management`. Trocar `META_TOKEN_KEY` invalida as conexões (reconectar).
- `META_ACCESS_TOKEN` + `META_BUSINESS_ID` (legado, opcional) — usados só se nenhum portfólio estiver conectado no painel (`lib/meta/graph.ts`, 0007)
- `CRON_SECRET` (secret, gerado aleatório em 2026-11-09) — protege `/api/cron/keepalive` (cron diário em `vercel.json` que impede a pausa do Supabase gratuito por 7 dias sem uso)
- `ANTHROPIC_API_KEY` (opcional, só para a IA do SDR WhatsApp e o botão "Otimizar com IA" do cardápio) — a análise das extensões (`/api/v1/analysis`) e a pesquisa (`/api/v1/research`) NÃO usam IA: o próprio sistema busca em fontes públicas e aplica regras
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (secret) — Google Agenda da IA do SDR (marcar reuniões com Meet)
- `CARDAPIOWEB_EXTENSION_IDS` (opcional) — id(s) do Chrome da extensão Cardápio Web (ver `docs/extensoes.md` §13 e `docs/integracao-extensoes-hub.md`)

Regras:
- `NEXT_PUBLIC_*` é embutida no build — se mudar, **refaça o build** (push de novo ou redeploy).
- Valores do tipo `Secret` não são revelados pela CLI/painel (mascarados); para espelhar de Production para Preview, re-cadastre-os no painel (Settings → Environment Variables) com escopo Preview — nunca cole valores no chat/commit.
- `.env.local` da máquina fica só com placeholders; valores reais vivem na Vercel.
- **Endereço público (decidido em 11/11/2026, com o rebrand Undercut): `https://undercuthub.vercel.app`** — não há domínio próprio (`undercut.example` nunca foi registrado; `undercut.hub` não existe, `.hub` não é TLD). `brand.baseUrl` em `packages/brand`. Aliases legados que continuam ativos: `undercuthub.vercel.app` e `undercuthub.vercel.app` — este último é o das extensões (`brand.extensionHubUrl`, fixo em `host_permissions`). Todos servem o mesmo deployment de produção — não remover nenhum.
- Projeto Vercel: **`orvia`** (público em `https://undercuthub.vercel.app`; `orvia.vercel.app` já estava ocupado; alias legado `nextjs-cardapio.vercel.app` segue ativo) — renomeado em 04/11/2026 por decisão do usuário.

## 📖 Sumário da documentação

- `docs/api.md` — API REST `/api/v1` (endpoints, escopos, If-Match, paginação)
- `docs/openapi.yaml` — Contrato OpenAPI 3.1 (esqueleto → fonte de `packages/api-types`)
- `docs/extensoes.md` — Extensões: registro, chaves, escopos, rotação, CORS, manifest.json
- `docs/webhooks.md` — Eventos, HMAC-SHA256, backoff, SSRF
- `docs/fotos-e-historico.md` — Pipeline de imagens, `menu_image_history`, restore, retenção
- `docs/roadmap-fase-1.md` — Roadmap com critérios de pronto
- `docs/decisoes-em-aberto.md` — Riscos e decisões pendentes (máx. 8)
- `docs/rebrand-inventario.md` — Inventário e decisões do rebrand para Undercut
- `docs/db-validacao.md` — Validação local do schema/RLS: o que passou, falhas e correções
- `docs/integracao-extensoes-hub.md` — Kit para as extensões (iFood/Cardápio Web): prompt, contrato e cliente pronto
