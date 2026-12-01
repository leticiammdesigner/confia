/**
 * Confia? · desafio por link.
 *
 * A partida inteira de quem desafia viaja dentro do endereço, sem servidor e sem conta. Quem
 * recebe joga as mesmas perguntas e, no fim, vê o que o amigo apostou em cada uma.
 *
 * Três decisões que vale conhecer antes de mexer:
 *
 * 1. As perguntas viajam pelo id, não pela posição no banco. O banco cresce, e índice faria
 *    todo link antigo passar a apontar para outra pergunta sem avisar ninguém. O id custa
 *    poucos bytes a mais e nunca mente.
 *
 * 2. O conteúdo é binário e vai em base64url, não em texto legível. Não é segurança, é
 *    cortesia: num jogo de perguntas, um link legível com as respostas do amigo entregaria o
 *    gabarito para quem abrisse o endereço antes de jogar.
 *
 * 3. O acerto de cada rodada não é gravado. Ele é recalculado comparando a resposta do amigo
 *    com o gabarito que quem recebe já tem no banco. Assim o link não tem como mentir sobre
 *    o placar, nem por adulteração nem por engano nosso.
 *
 * Formato (versão 1), em bytes:
 *   1  versão
 *   1  tamanho do apelido  +  apelido em UTF-8
 *   2  saldo final de quem desafiou
 *   1  número de rodadas
 *   por rodada:
 *     1  tamanho do id  +  id em ASCII
 *     2  valor apostado
 *     1  bits: 0-1 resposta (A-D), 2 modo (0 seco, 1 plinko)
 *     1  multiplicador vezes 100 (100 quando foi no seco)
 */

export const VERSAO_DESAFIO = 1;
const LETRAS = ['A', 'B', 'C', 'D'];
const APELIDO_MAX = 16;
export const RODADAS_MAX = 12;

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function deBase64url(txt) {
  const normal = txt.replace(/-/g, '+').replace(/_/g, '/');
  const cru = atob(normal + '='.repeat((4 - (normal.length % 4)) % 4));
  return Uint8Array.from(cru, (c) => c.charCodeAt(0));
}

/** Corta o apelido pelos bytes, não pelos caracteres: acento ocupa dois e estourava o campo. */
export function apelidoLimpo(nome) {
  const limpo = String(nome || '').trim().replace(/\s+/g, ' ');
  const bytes = new TextEncoder().encode(limpo);
  if (bytes.length <= APELIDO_MAX) return limpo;
  return new TextDecoder().decode(bytes.slice(0, APELIDO_MAX)).replace(/�$/, '');
}

/**
 * Empacota uma partida terminada no texto que vai no endereço.
 * @param {{apelido: string, saldo: number, rodadas: {perguntaId: string, betAmount: number, betMode: string, multiplier: number, answer: string}[]}} d
 */
export function empacotar(d) {
  const apelido = new TextEncoder().encode(apelidoLimpo(d.apelido));
  const saldo = Math.max(0, Math.min(65535, Math.round(d.saldo || 0)));
  const bytes = [VERSAO_DESAFIO, apelido.length, ...apelido, saldo >> 8, saldo & 255, d.rodadas.length];

  for (const r of d.rodadas) {
    const id = new TextEncoder().encode(r.perguntaId);
    const valor = Math.max(0, Math.min(65535, Math.round(r.betAmount || 0)));
    const letra = Math.max(0, LETRAS.indexOf(r.answer));
    const bits = letra | (r.betMode === 'plinko' ? 4 : 0);
    // sem Plinko o multiplicador é 1; guardar 100 mantém o campo com um tamanho só
    const mult = Math.max(0, Math.min(255, Math.round((r.multiplier || 1) * 100)));
    bytes.push(id.length, ...id, valor >> 8, valor & 255, bits, mult);
  }
  return base64url(bytes);
}

/**
 * Lê o texto do endereço. Devolve null quando o link não serve, por qualquer motivo: cortado
 * no meio por um aplicativo de mensagem, de uma versão futura, ou adulterado. Quem chama trata
 * null como "este convite não abre" e nunca como erro de programa.
 */
export function desempacotar(txt) {
  try {
    const b = deBase64url(String(txt || ''));
    let i = 0;
    const ler = (n) => { if (i + n > b.length) throw new Error('acabou antes da hora'); const f = b.slice(i, i + n); i += n; return f; };
    const um = () => ler(1)[0];

    if (um() !== VERSAO_DESAFIO) return null;
    const apelido = new TextDecoder().decode(ler(um()));
    const saldo = (um() << 8) | um();
    const n = um();
    if (!n || n > RODADAS_MAX) return null;

    const rodadas = [];
    for (let k = 0; k < n; k++) {
      const perguntaId = new TextDecoder().decode(ler(um()));
      if (!perguntaId) return null;
      const betAmount = (um() << 8) | um();
      const bits = um();
      const multiplier = um() / 100;
      rodadas.push({ perguntaId, betAmount, answer: LETRAS[bits & 3], betMode: bits & 4 ? 'plinko' : 'seco', multiplier });
    }
    // sobra no fim quer dizer que este texto não é o que diz ser
    if (i !== b.length) return null;
    if (new Set(rodadas.map((r) => r.perguntaId)).size !== rodadas.length) return null;
    return { apelido, saldo, rodadas };
  } catch {
    return null;
  }
}

/** O endereço para enviar, sem query e sem hash do que já estava aberto. */
export const enderecoDoDesafio = (local, texto) =>
  local.origin + local.pathname + '#d=' + texto;

/** Lê o convite do endereço aberto, se houver. */
export const desafioDoEndereco = (hash) => {
  const m = /^#d=(.+)$/.exec(String(hash || ''));
  return m ? desempacotar(m[1]) : null;
};
