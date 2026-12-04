# Undercut · Abastecimento PIX (extensão)
Instalar: `chrome://extensions` → Modo do desenvolvedor → Carregar sem compactação → esta pasta.
Fluxo: abra o Pix na Meta → clique na extensão → **Guardar o Pix desta tela** → confira e dê o OK no Undercut.
**Ensinar:** abra o pagamento da conta na Meta, escreva o valor, clique em **Ensinar** e gere o Pix como sempre. **Gerar:** em cada pedido da fila, repete os passos e PARA; o clique que gera o Pix é seu. Depois guarda sozinha.
Para se a conta, o valor ou a tela forem diferentes; nunca clica em cartão, pagar ou remover. Não guarda valor, conta, código nem o que você digita. Não paga e não envia. Permissão do Facebook é opcional e só pedida em Ensinar/Gerar (exceção à regra de hosts). Teste: `node scripts/test-pix-extension.mjs`. Login: só dono/coordenador (escopos `pix:ler`/`pix:escrever`).
## API para outra extensão (chave `X-API-Key` do login com `extension: "undercut-pix"`)
- `GET /api/v1/pix/queue` → `[{ id, account_id, account_name, client_name, amount }]`
- `POST /api/v1/pix/capture` `{ account_id, amount, code, expires_at? }` → guarda para conferência. O cliente vem do número da conta **lido na tela**; nunca envie o número da fila sem conferir. Recusa: valor diferente, recebedor que não é o Facebook, código repetido/vencido, conta sem cliente ou grupo.
