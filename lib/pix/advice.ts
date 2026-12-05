/**
 * Conselho da IA (Claude) para o Abastecimento PIX — só servidor.
 * Recebe um retrato SEM códigos Pix, telefones ou grupos e devolve até 4 tópicos curtos.
 * Nunca pede, gera ou envia nada: quem age é sempre o usuário.
 * Requer ANTHROPIC_API_KEY (Vercel → Environment Variables). Sem ela, a tela usa só as regras.
 */
import Anthropic from '@anthropic-ai/sdk'

export const ADVICE_MODEL = 'claude-opus-5-5'

const SYSTEM = `Você é o assistente do Abastecimento PIX de uma agência de tráfego pago.
Recebe em JSON um retrato das contas de anúncio pré-pagas (cliente, saldo, quantos dias o saldo dura, se precisa de Pix, valor sugerido, problema de cadastro) e dos pedidos abertos (status, valor, quando foi pedido, validade).
Status: aguardando_pix = esperando a Meta gerar; recebido = pronto para o usuário conferir e enviar; agendado/enviando = saindo no WhatsApp; falhou = não saiu.
Responda em português do Brasil, em no máximo 4 tópicos curtos (até 25 palavras cada), começando pelo mais urgente: o que fazer agora e por quê, com nomes dos clientes e valores em R$.
Use só os dados do JSON; não invente. Você não envia nada: todo envio é aprovado pelo usuário. Sem títulos nem introdução.`

export async function pixAdvice(snapshot: unknown, client: Anthropic = new Anthropic()): Promise<string> {
  const res = await client.beta.messages.create({
    model: ADVICE_MODEL,
    max_tokens: 2000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system: SYSTEM,
    messages: [{ role: 'user', content: JSON.stringify(snapshot) }],
  })
  if (res.stop_reason === 'refusal') throw new Error('A IA não quis responder agora. Use as dicas abaixo.')
  const text = res.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
  if (!text) throw new Error('A IA não respondeu. Tente de novo.')
  return text.slice(0, 1500)
}
