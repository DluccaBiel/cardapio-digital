/**
 * Interruptores de funcionalidades do painel.
 *
 * DISPAROS_ENABLED — menu Disparos (envio em massa para leads). Desativado em 29/11/2026 a pedido do usuário:
 * por enquanto o WhatsApp é usado só pelos Relatórios. Com false: o item some do menu, a rota /disparos
 * redireciona para Relatórios, o SDR não oferece "enviar para Disparos" e nenhum disparo é enviado.
 * Para religar, troque para true (os dados de campanhas continuam no banco).
 */
export const DISPAROS_ENABLED = false

/** SDR escondido em 03/12/2026: o menu deu lugar ao Abastecimento PIX. Dados e robô continuam; para voltar, troque para true. */
export const SDR_ENABLED = false
