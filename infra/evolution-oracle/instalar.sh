#!/usr/bin/env bash
# Roda NA VM da Oracle (Ubuntu), dentro de ~/undercut-evolution, chamado pelo conectar-oracle.ps1.
# Instala o Docker (instalador oficial), libera as portas 80/443 no firewall do Ubuntu e sobe Evolution + Postgres + Caddy.
# Não imprime chaves. Pode rodar de novo quantas vezes quiser (só atualiza).
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Falta o .env (rode o conectar-oracle.ps1 no seu PC)."; exit 1; }
chmod 600 .env

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Instalando o Docker (get.docker.com, oficial)"
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sudo sh /tmp/get-docker.sh
  sudo usermod -aG docker "$USER" || true
fi
sudo systemctl enable --now docker >/dev/null

# A imagem Ubuntu da Oracle bloqueia tudo menos a 22 no iptables: libera 80 (certificado) e 443 (HTTPS).
for p in 80 443; do
  if ! sudo iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null; then
    sudo iptables -I INPUT 6 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
  fi
done
if command -v netfilter-persistent >/dev/null 2>&1; then sudo netfilter-persistent save >/dev/null; fi

echo "==> Subindo o WhatsApp (a 1ª vez baixa as imagens; leva alguns minutos)"
sudo docker compose --env-file .env up -d --pull always

DOMAIN=$(grep '^DOMAIN=' .env | cut -d= -f2)
for i in $(seq 1 60); do
  if curl -fsS -o /dev/null "https://$DOMAIN/"; then echo "PRONTO: https://$DOMAIN"; exit 0; fi
  sleep 5
done
echo "A Evolution subiu, mas o HTTPS ainda não respondeu. Confira a regra de entrada 80/443 na Oracle (Security List) e veja: sudo docker compose logs caddy"
exit 2
