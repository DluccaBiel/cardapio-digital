# Undercut · Abastecimento PIX (extensão)
Instalar: `chrome://extensions` → Modo do desenvolvedor → Carregar sem compactação → esta pasta.
Fluxo: abra o Pix na Meta → clique na extensão → **Guardar o Pix desta tela** → confira e dê o OK no Undercut.
Só lê a aba quando você clica (`activeTab`). Não gera, não paga e não envia. Login: só dono/coordenador (escopos `pix:ler`/`pix:escrever`).
## API para outra extensão (chave `X-API-Key` do login com `extension: "undercut-pix"`)
- `GET /api/v1/pix/queue` → `[{ id, account_id, account_name, client_name, amount }]`
- `POST /api/v1/pix/capture` `{ account_id, amount, code, expires_at? }` → guarda para conferência. O cliente vem do número da conta **lido na tela**; nunca envie o número da fila sem conferir. Recusa: valor diferente, recebedor que não é o Facebook, código repetido/vencido, conta sem cliente ou grupo.
