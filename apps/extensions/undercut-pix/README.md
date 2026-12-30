# Undercut · Abastecimento PIX (extensão)
Instalar: `chrome://extensions` → Modo do desenvolvedor → Carregar sem compactação → esta pasta.
Fluxo (v0.11.0): entre com o login do Undercut no ícone da extensão e deixe o Chrome aberto com o Facebook logado. Cada pedido em "Esperando o Pix da Meta" vira Pix sozinho (a cada 30 s, ou na hora com a tela do Undercut aberta) → confira e dê o OK no Undercut. Cada pessoa (ex.: gestor com workspace próprio) usa o próprio login e só vê as próprias contas. Baixar: `/extensoes/undercut-pix.zip` (link na tela Abastecimento PIX).
**Ensinar:** abra o pagamento da conta na Meta, escreva o valor, clique em **Ensinar** e gere o Pix como sempre. **Gerar:** em cada pedido da fila, repete os passos e PARA; o clique que gera o Pix é seu. Depois guarda sozinha.
Para se a conta, o valor ou a tela forem diferentes; nunca clica em cartão, pagar ou remover. Não guarda valor, conta, código nem o que você digita. Não paga e não envia. Permissão do Facebook (adsmanager/business/www) vem na instalação para o botão flutuante (exceção à regra de hosts, pedida pelo usuário em 04/12/2026).

**Aprender (botão PIX flutuante):** no Gerenciador com `act=` no endereço, escreva o valor, clique em Aprender, gere o Pix, clique em Terminar e baixe/copie o relatório. Grava cliques e o FORMATO dos pedidos que o site faz (como a extensão iFood), trocando conta, valor e código por {CONTA}/{VALOR}/{CODIGO_PIX}; tokens/cookies/cabeçalhos nunca. Teste: `node scripts/test-pix-extension.mjs`. Login: só dono/coordenador (escopos `pix:ler`/`pix:escrever`).
## Meta lenta para listar o Pix criado (v0.14.0)

- 15/12/2026: depois do "Avançar" a Meta criou o Pix, mas ele só entrou em "Fundos pré-pagos pendentes" segundos/minutos depois; a extensão olhava uma vez só (e o sinal "Atividade de pagamento" também está no menu lateral) e desistia.
- Agora espera a linha "PIX: R$ …" do mesmo valor (até 12 s; 25 s depois de um "Avançar"), recarrega e procura até 4 vezes (~3 min) e nunca cria outro.
- Pedido que "pode ter gerado um Pix" fica 3 h só procurando o pendente (pela tela, nunca pelo pedido direto). Quando aparece, lê o código dele.

## API para outra extensão (chave `X-API-Key` do login com `extension: "undercut-pix"`)
- `GET /api/v1/pix/queue` → `[{ id, account_id, account_name, client_name, amount }]`
- `POST /api/v1/pix/capture` `{ account_id, amount, code, expires_at? }` → guarda para conferência. O cliente vem do número da conta **lido na tela**; nunca envie o número da fila sem conferir. Recusa: valor diferente, recebedor que não é o Facebook, código repetido/vencido, conta sem cliente ou grupo.

## Gerar pelo botão PIX (v0.5.0)
No Gerenciador, o botão **PIX** mostra a fila do Undercut. **Gerar Pix** (um) ou **Gerar Pix de todos**: a extensão repete o pedido da própria Meta que cria o Pix (`BillingThirdPartyAddFundsStateInitMutation`), sempre com `platformized_ebanx_pix_BR`, usando a sessão da aba (que nunca sai da página). Confere conta (`payer_id`), valor em centavos e o código antes de guardar. Se a Meta mandar para a tela da EBANX, abre a tela, lê o código e guarda para a conta que abriu a aba. Molde reaprendido sozinho quando você gera um Pix pela tela; molde de cartão/boleto nunca é aceito.
Testes: `node scripts/test-pix-learn.mjs` (10) · `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node scripts/test-pix-generate.mjs` (11) · `node scripts/test-pix-extension.mjs` (12).

## Coleta automática (v0.6.0)
Ligada por padrão (caixa no botão PIX). A cada minuto o background lê a fila; se há pedido esperando, usa uma aba do Gerenciador (abre em segundo plano e fecha depois, se precisar) e gera sozinho. Cada pedido é tentado no máximo 1 vez a cada 15 min. Precisa estar logado no Facebook e na extensão. O envio aos grupos continua só com o OK no Undercut.
Teste: `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node scripts/test-pix-auto.mjs` (7). Os testes de Chrome bloqueiam a internet real (`--host-resolver-rules`).

## Contas da segunda tela — dLocal (v0.7.0)
Algumas contas (ex.: Império, Pingo Churrascaria) não aceitam o pedido direto (EBANX): a Meta responde "Forma de pagamento não disponível" e nada é criado. Nesses casos a coleta automática segue a TELA, numa aba só daquela conta (`screen.js`):
Adicionar saldo → Outra → valor → confere que SÓ o PIX está marcado e que o "Valor total" é o pedido → Avançar → a janela que a Meta abriria (`www.facebook.com/billing_interfaces/third_party_initialization/`, às vezes direto, às vezes por "Abrir PIX") vira uma aba da extensão → `facebook.dlocal.com` (Pix pendente: `pay.dlocal.com`, código num campo da página — v0.15.0) → o código vem do botão "Copiar código" (`data-clipboard-text`), confere CRC e "Valor a pagar" e guarda para o seu OK. Nunca clica em cartão/boleto/outro meio nem em pagar. O Undercut aceita recebedor Facebook, EBANX ou DLOCAL.
Teste: `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node scripts/test-pix-screen.mjs` (7).

## Começa sozinha pelo Undercut (v0.8.0)
Com a tela **Abastecimento PIX** do Undercut aberta no MESMO Chrome, a extensão (`hub.js`, só lê a tela) vê "2. Esperando o Pix da Meta (N)" e começa na hora — não precisa abrir o botão PIX nem esperar o relógio de 1 min. Gera um Pix por conta (pedido direto ou pela tela, cada conta na própria aba) e guarda no ponto 1. O WhatsApp só sai depois do seu "Conferir e enviar". Teste: `node scripts/test-pix-kick.mjs` (5).

## Mostra no celular por que não gerou (v0.9.0)
Depois de cada rodada automática, a extensão manda ao Undercut (`POST /api/v1/pix/report`, escopo `pix:escrever`) a última linha de cada pedido ainda esperando (ex.: "Pingo: a Meta pediu login"). Aparece embaixo do pedido em "Esperando o Pix da Meta" — dá para ver de qualquer aparelho. Nunca envia código Pix (o servidor mascara qualquer coisa parecida) e só grava em pedido `aguardando_pix` do mesmo workspace.

## v0.10.0 (06/12/2026) — sem janela na frente

- A geração pela tela abre a conta numa **janela minimizada** (nada aparece na frente). O `awake.js` (registrado só durante a coleta, só em abas que já nascem escondidas) faz a página da Meta se ver visível, para ela mostrar o "Valor total".
- Se a tela escondida falhar **antes** de gerar qualquer coisa (não leu o valor total, não abriu "Adicionar fundos"…), tenta de novo uma vez numa janela à frente, que fecha sozinha. A linha do painel diz "(escondido não deu: …)" quando isso acontece.

## v0.11.0 (09/12/2026) — sem botão, mais rápida

- **Sem botão flutuante e sem "Ensinar"** na página da Meta: `float.js`/`engine.js` saíram; a geração fica em `gen.js` (sem UI). O ícone da extensão mostra login, fila, última rodada, **Gerar agora** e **Guardar Pix da tela** (reserva manual).
- **Relógio a cada 30 s** (era 1 min).
- **Conta sem código** (a Meta responde ao pedido direto sem código e sem tela da EBANX — Alva/Pingo) → segue a TELA na mesma rodada (antes parava com "não devolveu código nem tela").
- **Rota lembrada por conta** (`routes`): conta que já usou a tela vai direto para ela, sem repetir o pedido direto.
- **Telas em paralelo** (até 3 contas ao mesmo tempo, cada uma na própria janela minimizada) — gravações de `screenJobs`/`pending` em fila (`edit`).
- **Nova tentativa**: `retryAt` por pedido — 3 min quando nada foi gerado, 15 min quando algo pode ter sido gerado.
- Espera depois de "Avançar": 75 s (era 45 s).
- Testes: `node scripts/test-pix-fast.mjs` (8) · `test-pix-screen.mjs` (7) · `test-pix-auto.mjs` (7) · `test-pix-kick.mjs` (5), todos com `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1`.

## v0.13.0 (14/12/2026) — EBANX por link e Pix pendente reaproveitado

- Causa do erro "a Meta não mostrou o Pix depois de Avançar": a Meta passou a abrir a EBANX por um **link comum**
  (`<a target=_blank>`, embrulhado em `l.facebook.com/l.php?u=…`), não por `window.open`. O Pix era criado na Meta,
  mas a extensão não via o endereço.
- Agora: links desembrulhados (`unwrap`) no `hook.js` e no `screen.js`; clique em link da EBANX/dLocal durante a geração
  vira aviso para a extensão; a resposta do "Avançar" também é lida.
- **Antes de gerar**, a extensão procura um Pix **pendente do mesmo valor** na conta ("Fundos pré-pagos pendentes":
  dados da página `instrument_type: PIX` + `download_link`, ou o menu "Mais opções") e lê esse — **nenhum Pix novo**.
- Sem resposta depois do "Avançar": recarrega a página e lê o Pix em "Fundos pré-pagos pendentes" (nunca gera outro).
- "Pode ter gerado um Pix" repete em 15 min (antes 1 h), já que a repetição reaproveita o pendente.
- Testes: `scripts/test-pix-screen.mjs` (12/12, Meta falsa com link embrulhado, Pix silencioso e pendente).

## v0.12.0 (11/12/2026) — Pix gerado nunca se perde

- **Tela (dLocal/EBANX)**: o Pix visto depois do "Avançar" é guardado pela própria tela (`screen.js`), com a conta e o valor do pedido, ANTES de a janela fechar (antes dependia do `gen.js` buscar a fila de novo — a janela fechava em 4 s e o código se perdia).
- **Nunca fecha no meio**: depois do "Avançar" (`screenStep`), a janela espera mais 2 min (antes cortava em 2 min no total, às vezes com a Meta ainda gerando).
- **Sem Pix repetido**: tudo que pode ter criado um Pix ("Avançar" sem resposta, Meta demorou, segunda tela sem código) só é tentado de novo depois de 1 h, com aviso "Pode ter gerado um Pix" na tela do Undercut. Antes repetia em 3 min e gerava outro.
- **EBANX/dLocal sem código**: avisa o Undercut e fecha a janela (antes ficava só na página).
- Janela que a Meta abre direto na EBANX/dLocal também é seguida (antes era engolida).
- Conta sem a linha "Valor total" (algumas dLocal): confere pelo valor do campo.
- Rota "pela tela" vale 1 dia; depois tenta o pedido direto de novo.


## v0.15.0 (16/12/2026)

- O link do Pix pendente da dLocal passou a ser `pay.dlocal.com` (antes só `facebook.dlocal.com`): a extensão não rodava lá e o pedido ficava parado em "lendo o código dele". Agora vale qualquer `*.dlocal.com`.
- Tela do Pix (EBANX/dLocal) espera o código até 3 min (janela minimizada carrega devagar).
- Tela do Pix que não responde em 4 min: a extensão fecha a janela, avisa o Undercut e, em 3 min, procura o Pix pendente de novo (nunca cria outro).

## v0.16.0 (16/12/2026)

- Pix pendente cujo código JÁ foi enviado num abastecimento anterior (o cliente ainda não pagou aquele, então a Meta continua mostrando): o Undercut recusa repetir o código. Antes a extensão insistia nele a cada 15 min; agora marca esse link (7 dias), avisa na tela e, em 30 s, lê outro pendente do mesmo valor ou gera um Pix novo.
- O aviso da tela do Pix não é mais apagado pelo "lendo o código dele…" da mesma rodada.

## v0.19.0 (30/12/2026) — uma conta por vez

- Gera o Pix de UMA conta por vez (antes eram 3 janelas da Meta juntas: pesava o PC e a Meta deixava de mostrar o Pix).
- Conta em que a janela escondida chegou ao "Avançar" e a Meta não mostrou o Pix: nas próximas 24 h abre numa janela
  normal, sem roubar o foco (o Chrome desacelera páginas minimizadas). A 2ª tela dessa conta também abre assim.
- Falha "não mostrou o Pix" agora diz o que a janela mostrava e o NOME dos pedidos que a Meta respondeu
  (sem códigos nem números longos), para diagnosticar sem adivinhar.

## v0.18.0 (17/12/2026) — sempre um Pix NOVO

- Nunca lê nem reaproveita Pix pendentes antigos (o cliente pode não ter pago): toda tentativa cria um Pix novo pela tela.
- Depois do "Avançar", lê o código onde ele aparecer: (1) na própria janela da Meta (campo/texto/"Copiar código"),
  (2) na segunda tela da EBANX/dLocal — inclusive quando a Meta abre uma ABA/JANELA nova por conta própria
  (`chrome.tabs.onCreated` com `openerTabId` da tela da conta) — ou (3) na resposta da Meta (mutações de pagamento,
  nunca a lista de pendentes). Confere o valor dentro do código (campo 54) e o CRC antes de guardar.
- Acabou o modo "só procurar o pendente por 3 h": qualquer falha → gera outro Pix em 3 min (código já usado: 30 s).

## v0.17.0 (16/12/2026)

- Pix pendente com "Data de vencimento indisponível" (morto: a tela da dLocal não mostra código) é ignorado.
- Pix pendente ANTIGO que não abriu o código em 4 min (ou falhou na tela) é descartado e, em 30 s, a extensão lê outro ou gera um Pix novo — não fica mais 3 h "só procurando" (isso vale só para Pix que a própria extensão acabou de criar).
- Ao atualizar, limpa as marcas "pode ter gerado" que a v0.15/0.16 punha por engano nesses casos.
