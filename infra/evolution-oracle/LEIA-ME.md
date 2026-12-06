# WhatsApp do Undercut 24 h na Oracle Cloud (grátis)

Hoje o WhatsApp (Evolution API) roda no seu PC, com um túnel aberto pelo terminal: desligou o PC, nada sai.
Aqui ele passa a rodar numa VM **Always Free** da Oracle, sempre ligada, com HTTPS automático
(`https://<ip-com-tracos>.sslip.io`, sem comprar domínio).

## 1. Criar a VM (você, uma vez — ~15 min)

1. Crie a conta em https://www.oracle.com/cloud/free/ (pede cartão só para verificar; o Always Free não cobra).
   Escolha a região **Brazil East (Sao Paulo)** — não dá para trocar depois.
2. Menu → **Compute → Instances → Create instance**:
   - Nome: `undercut-whatsapp`
   - Image: **Canonical Ubuntu 24.04** (ou 22.04)
   - Shape: **Ampere VM.Standard.A1.Flex** com 1 OCPU e 6 GB (Always Free). Se disser "sem capacidade",
     tente outra hora ou use **VM.Standard.E2.1.Micro** (também grátis).
   - Networking: deixe criar a VCN nova com **IP público**.
   - SSH keys: **Generate a key pair for me** → **Save private key** (vai para Downloads, ex.: `ssh-key-2026-12-06.key`).
   - Create. Espere ficar **Running** e copie o **Public IP address**.
3. Liberar a internet nas portas 80 e 443: na página da instância → **Subnet** → **Default Security List** →
   **Add Ingress Rules**: Source CIDR `0.0.0.0/0`, IP Protocol TCP, Destination Port Range `80,443` → Add.

## 2. Ligar (no seu PC, na pasta do projeto)

```powershell
powershell -ExecutionPolicy Bypass -File infra\evolution-oracle\conectar-oracle.ps1
```

Ele pergunta o IP público da VM e acha sozinho a chave `ssh-key-....key` mais recente em Downloads
(ou passe `-Ip 123.45.67.89 -Chave "C:\caminho\da\chave.key"`).

O script copia tudo, instala Docker + Evolution + HTTPS na VM, grava `EVOLUTION_API_URL`/`EVOLUTION_API_KEY` na Vercel
e faz o redeploy. Nenhuma chave aparece na tela.

## 3. Conectar o número (uma vez)

Undercut → **Relatórios → Conexões → Gerar QR code** → leia com o WhatsApp do celular.
Depois disso pode fechar o terminal e desligar o PC: relatórios e Pix aprovados saem pela Oracle.

## Importante

- **Não rode mais** `infra\evolution-local\iniciar-whatsapp.ps1` (ele aponta a Vercel de volta para o túnel do PC).
  Para parar o WhatsApp do PC: `docker compose -f infra\evolution-local\docker-compose.yml down`.
- Atualizar a VM: rode o mesmo `conectar-oracle.ps1` de novo (mantém senha e sessão).
- Ver o que está rodando na VM: `ssh -i $env:USERPROFILE\.ssh\oracle-undercut.key ubuntu@SEU_IP "sudo docker compose -f ~/undercut-evolution/docker-compose.yml ps"`.
- O **Pix da Meta** continua sendo gerado pela extensão no Chrome do PC (a Meta não tem API para isso).
  Longe do PC: no celular, botão **Gerar pelo celular** em cada pedido.
