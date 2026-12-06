# WhatsApp via Evolution API (sem robô local)

Decidido em 2026-11-29: o robô local (`apps/whatsapp-worker`) deixa de ser usado por **Relatórios** e **Disparos**.
O painel na Vercel conversa por HTTP com uma **Evolution API** (código aberto, gratuita) que fica ligada 24 h em
um servidor próprio. A Vercel não consegue segurar a conexão do WhatsApp por QR — a Evolution faz isso por nós.

```text
 Painel (Vercel)  ──HTTP (apikey)──▶  Evolution API (servidor 24 h)  ──▶ WhatsApp
   ▲   │                                   │
   │   └── cron externo a cada 1 min ──▶ /api/cron/whatsapp  (agendamentos + fila + disparos)
   └────── webhook (QR novo, conectou/caiu, "SAIR") ◀───┘    /api/whatsapp/webhook?token=…
```

## O que mudou no painel

| Antes (robô) | Agora (Evolution) |
|---|---|
| "Robô desligado", `npm run worker`, `instalar-robo.cmd`, botão "Iniciar Robô no PC" | Removidos |
| QR aparecia quando o robô estivesse ligado | **Gerar QR code** cria a conexão e mostra o QR real na hora |
| Status vinha do banco (podia dizer "conectado" sem estar) | Status consultado **agora** na Evolution; sem resposta → "Sem resposta", nunca "conectado" |
| Grupos lidos sozinhos (e "Lendo os grupos…" eterno) | Grupos lidos **só ao clicar em Sincronizar grupos**, depois de conectar |
| Robô enviava fila/disparos | Vercel envia: tela aberta (a cada 30 s) + cron externo (tela fechada) |

Proteções mantidas: ≥ 20 s entre mensagens, janela de horário/dias, limite diário, "digitando…", opt-out por
"SAIR" (via webhook), pausa após 5 falhas seguidas, reservas atômicas no banco (duas chamadas não duplicam envio).

Ainda no robô (fora deste escopo): **SDR WhatsApp** (respostas da IA) e a pesquisa de empresas do SDR.

## 1. Hospedar a Evolution API (uma vez)

**Kit pronto (recomendado, desde 06/12/2026):** `infra/evolution-oracle/` — VM Always Free da Oracle + Caddy (HTTPS em `<ip>.sslip.io`).
Você cria a VM (passo a passo em `infra/evolution-oracle/LEIA-ME.md`) e roda `conectar-oracle.ps1 -Ip ... -Chave ...`: instala tudo,
grava `EVOLUTION_API_URL`/`EVOLUTION_API_KEY` na Vercel e faz o redeploy, sem exibir chaves. Depois disso **não** use mais
`infra/evolution-local/iniciar-whatsapp.ps1` (ele aponta a Vercel de volta para o túnel do PC).

Precisa de uma máquina **sempre ligada** com Docker. Opção gratuita de verdade: **Oracle Cloud – Always Free**
(VM ARM gratuita para sempre; pede cartão só para verificação). Alternativas pagas simples: Railway/Fly (~US$ 5/mês)
ou qualquer VPS. Plano grátis que "dorme" (ex.: Render free) **não serve** — derruba o WhatsApp.

`docker-compose.yml` mínimo (Evolution v2 + Postgres). Confira a versão atual na documentação oficial
(https://doc.evolution-api.com) antes de subir:

```yaml
services:
  evolution:
    image: atendai/evolution-api:v2.2.3
    restart: always
    ports: ["8080:8080"]
    environment:
      SERVER_URL: https://whatsapp.SEU-DOMINIO.com
      AUTHENTICATION_API_KEY: TROQUE-POR-UMA-CHAVE-LONGA-ALEATORIA
      DATABASE_ENABLED: "true"
      DATABASE_PROVIDER: postgresql
      DATABASE_CONNECTION_URI: postgresql://evolution:SENHA@postgres:5432/evolution
      CACHE_LOCAL_ENABLED: "true"
    depends_on: [postgres]
    volumes: [evolution_instances:/evolution/instances]
  postgres:
    image: postgres:16
    restart: always
    environment:
      POSTGRES_USER: evolution
      POSTGRES_PASSWORD: SENHA
      POSTGRES_DB: evolution
    volumes: [pg:/var/lib/postgresql/data]
volumes: { evolution_instances: {}, pg: {} }
```

Coloque HTTPS na frente (Caddy/Nginx/Cloudflare Tunnel). A chave `AUTHENTICATION_API_KEY` é segredo: nunca no
repositório nem no chat.

## 2. Variáveis na Vercel (Production e Preview)

- `EVOLUTION_API_URL` — ex.: `https://whatsapp.seu-dominio.com`
- `EVOLUTION_API_KEY` — a `AUTHENTICATION_API_KEY` da Evolution (Secret)
- `EVOLUTION_WEBHOOK_SECRET` — opcional (sem ele usa `CRON_SECRET`)

Depois de cadastrar, faça um redeploy. No painel: **Relatórios → Conexões → Gerar QR code**.

## 3. Envio com a tela fechada (cron a cada 1 min)

O plano gratuito da Vercel só roda cron 1×/dia, então use um agendador externo gratuito, ex. **cron-job.org**:

- URL: `https://undercuthub.vercel.app/api/cron/whatsapp`
- A cada 1 minuto, método GET
- Cabeçalho: `Authorization: Bearer <CRON_SECRET>` (o mesmo cadastrado na Vercel)

Abastecimento PIX: o "Conferir e enviar" já dispara o envio no servidor em segundo plano (`waitUntil`, até ~4 min),
então funciona do celular com a tela fechada mesmo sem agendador. O agendador continua necessário para relatórios agendados.

Sem esse agendador, agendamentos e filas só andam enquanto uma tela de Relatórios/Disparos estiver aberta
(ou quando você clica em enviar/iniciar). Agendamento perdido por mais de 3 h é reagendado, nunca enviado fora de hora.

## Arquivos

- `lib/whatsapp/evolution.ts` — cliente HTTP da Evolution (só servidor)
- `lib/whatsapp/session.ts` — QR, status real, desconectar, sincronizar grupos
- `lib/whatsapp/dispatch.ts` — ciclo de envio (agendamentos, fila de relatórios, disparos)
- `lib/whatsapp/schedule.ts` — regras puras (janela, intervalo, opt-out) — `tests/whatsapp-evolution.test.ts`
- `app/api/cron/whatsapp/route.ts`, `app/api/whatsapp/webhook/route.ts`
- Sem migration: reaproveita `whatsapp_sessions`/`whatsapp_groups`/`reports`/`broadcast_*`
  (`worker_seen_at` passou a ser "última verificação real no servidor do WhatsApp").
