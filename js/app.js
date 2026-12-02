/**
 * Confia? · controlador da interface. Toda mudança de jogo passa pelo motor (motor/partida.js);
 * aqui só se desenha a fase atual, se salva o estado e se encaminham os toques.
 */
import { BANCO } from './dados/banco.js';
import * as M from './motor/partida.js';
import * as R from './motor/regras.js';
import { MULTIPLICADORES, geradorLivre } from './motor/plinko.js';
import { sortearPerguntas, jogaveis, naoRevisadaDeTeste } from './motor/perguntas.js';
import { textoCompartilhar } from './motor/compartilhar.js';
import * as S from './persistencia.js';
import { criarAdaptadorDeAnuncios } from './anuncios.js';
import { svgTabuleiro, animarPlinko, rotuloMult } from './ui/plinko.js';
import { registrar } from './eventos.js';
import { empacotar, apelidoLimpo, enderecoDoDesafio, desafioDoEndereco } from './motor/desafio.js';

const app = document.getElementById('app');
const avisos = document.getElementById('avisos');
const POR_ID = new Map(BANCO.map(q => [q.id, q]));
const JOGAVEIS = new Set(jogaveis(BANCO).map(q => q.id));
const anuncios = criarAdaptadorDeAnuncios(null); // sem provedor: opção de anúncio fica escondida
/** Ajuste fino da aposta (botões − e +). Só interface: não muda limites nem economia. */
const PASSO = 5;
const NOME_MODO = { rapida: 'Partida rápida', completa: 'Partida completa', diario: 'Desafio do dia' };

/** @type {import('./motor/partida.js').Partida|null} */
let partida = null;
let tela = 'home';
let rascunho = { modo: 'seco', valor: null };
let mostrarResultadoPlinko = false;
let confirmandoNova = false;
let animacao = null;
let ocupado = false;
/** Convite lido do endereço e ainda não aceito. Vira partida.convite quando a pessoa aceita. */
let convitePendente = null;
/** Por que um link de desafio não abriu. Quem clicou merece saber, em vez de cair na home. */
let conviteProblema = '';
let apelidoRascunho = '';
let linkCriado = '';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pts = n => `${n} ${Math.abs(n) === 1 ? 'ponto' : 'pontos'}`;
const sinal = n => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const reduzirMovimento = () => {
  const p = S.preferencias().reduzirMovimento;
  return p == null ? matchMedia('(prefers-reduced-motion: reduce)').matches : p;
};
const anunciar = t => { avisos.textContent = ''; setTimeout(() => (avisos.textContent = t), 30); };

// ------------------------------------------------------------------ estado
function iniciar() {
  // O convite vem antes de tudo: quem abriu um link quer ver o desafio, não a partida de ontem.
  convitePendente = lerConvite();
  const salva = S.partidaSalva();
  // Partida zerada ou terminada abre na home: cair direto no "Zerou!" de ontem parece saldo perdido.
  if (salva && M.estadoValido(salva, JOGAVEIS)) { partida = salva; if (partida.phase !== 'fim' && partida.phase !== 'zerado') tela = 'jogo'; }
  else if (salva) S.apagarPartida();
  const pref = document.getElementById('menosMovimento');
  pref.checked = reduzirMovimento();
  pref.addEventListener('change', () => S.salvarPreferencias({ reduzirMovimento: pref.checked }));
  const dialogo = document.getElementById('comoJogar');
  document.getElementById('abrirComoJogar').addEventListener('click', () => { dialogo.showModal(); registrar('como_jogar_aberto'); });
  app.addEventListener('click', aoClicar);
  // "Confia?" no cabeçalho volta ao início do jogo sem recarregar; "Todos os jogos" (Matutar UI) leva à home.
  // A partida fica salva neste navegador, então sair para a home não perde nada e não precisa de aviso.
  document.getElementById('inicioJogo').addEventListener('click', e => { e.preventDefault(); tela = 'home'; confirmandoNova = false; render(); });
  window.matutarSaida = () => null;
  app.addEventListener('input', aoDigitar);
  app.addEventListener('change', aoDigitar);
  // Clicar num link de desafio com o jogo já aberto muda só o endereço, sem recarregar nada.
  // Sem isto, o convite chegava e a tela não mudava: parecia um link quebrado.
  window.addEventListener('hashchange', () => {
    const d = lerConvite();
    if (!d && !conviteProblema) return;
    convitePendente = d;
    tela = 'convite';
    if (d) registrar('desafio_recebido', { rodadas: d.rodadas.length });
    render();
  });
  if (convitePendente || conviteProblema) {
    tela = 'convite';
    if (convitePendente) registrar('desafio_recebido', { rodadas: convitePendente.rodadas.length });
  }
  render(false);
}

/**
 * Um convite só abre se o banco de quem recebe ainda puder jogar aquelas perguntas.
 * O banco muda: pergunta entra, e pergunta sai de partida por decisão editorial (R010 e ani-001
 * já saíram). Um link feito antes disso aponta para pergunta que aqui não joga mais, e abrir a
 * partida assim daria erro no meio dela. Melhor dizer na cara que o convite não abre.
 */
function lerConvite() {
  conviteProblema = '';
  if (!/^#d=/.test(location.hash || '')) return null;
  const d = desafioDoEndereco(location.hash);
  if (!d) { conviteProblema = 'incompleto'; return null; }
  if (!Object.values(M.RODADAS).includes(d.rodadas.length)) { conviteProblema = 'incompleto'; return null; }
  if (!d.rodadas.every(r => JOGAVEIS.has(r.perguntaId))) { conviteProblema = 'perguntas'; return null; }
  return d;
}

function aceitarDesafio() {
  const d = convitePendente;
  if (!d) return;
  const ids = d.rodadas.map(r => r.perguntaId);
  const mode = Object.keys(M.RODADAS).find(k => M.RODADAS[k] === ids.length && k !== 'diario') || 'rapida';
  if (partida && partida.phase !== 'fim') registrar('partida_abandonada', { gameId: partida.gameId, rodada: partida.roundIndex + 1 });
  partida = M.criarPartida({ mode, perguntas: ids, convite: d });
  S.marcarRecentes(ids);
  S.salvarPartida(partida);
  rascunho = { modo: 'seco', valor: null };
  tela = 'jogo'; confirmandoNova = false; mostrarResultadoPlinko = false; convitePendente = null;
  // Sem tirar o #d= do endereço, recarregar no meio da partida cairia de novo na tela de convite
  // e o progresso iria embora. O convite já está guardado dentro da partida.
  history.replaceState(null, '', location.pathname);
  registrar('desafio_aceito', { gameId: partida.gameId, mode });
  render();
}

/** Toda transição passa aqui: valida no motor, salva e redesenha. Toque duplo vira erro de transição e é ignorado. */
function aplicar(transicao, evento) {
  if (ocupado) return false;
  ocupado = true;
  try {
    const novo = transicao(partida);
    partida = novo;
    S.salvarPartida(partida);
    if (partida.phase === 'fim') guardarNoHistorico();
    if (evento) registrar(evento.nome, { gameId: partida.gameId, mode: partida.mode, rodada: partida.roundIndex + 1, ...evento.dados });
    return true;
  } catch (e) {
    if (!(e instanceof M.ErroDeTransicao)) throw e;
    return false;
  } finally { ocupado = false; }
}

function guardarNoHistorico() {
  const r = M.resumo(partida);
  if (S.registrarNoHistorico({ gameId: partida.gameId, mode: partida.mode, saldo: r.saldoFinal, acertos: r.acertos, rodadas: r.rodadasJogadas, em: partida.completedAt }))
    registrar('partida_concluida', { gameId: partida.gameId, mode: partida.mode, saldo: r.saldoFinal, acertos: r.acertos, recuperacoes: r.recuperacoes });
}

function novaPartida(mode = 'rapida') {
  const ids = sortearPerguntas(BANCO, M.RODADAS[mode], S.perguntasRecentes(), geradorLivre(), { diario: mode === 'diario' });
  S.marcarRecentes(ids);
  if (partida && partida.phase !== 'fim') registrar('partida_abandonada', { gameId: partida.gameId, rodada: partida.roundIndex + 1 });
  partida = M.criarPartida({ mode, perguntas: ids });
  S.salvarPartida(partida);
  rascunho = { modo: 'seco', valor: null };
  tela = 'jogo'; confirmandoNova = false; mostrarResultadoPlinko = false;
  registrar('partida_iniciada', { gameId: partida.gameId, mode });
  render();
}

// ------------------------------------------------------------------ eventos
function aoClicar(e) {
  const alvo = e.target.closest('[data-acao]');
  if (!alvo || alvo.disabled || alvo.getAttribute('aria-disabled') === 'true') return;
  const acao = alvo.dataset.acao;
  if (acao === 'nova') { if (partida && partida.phase !== 'fim' && !confirmandoNova) { confirmandoNova = true; render(); return; } return novaPartida('rapida'); }
  if (acao === 'cancelar-nova') { confirmandoNova = false; return render(); }
  if (acao === 'continuar') { tela = 'jogo'; return render(); }
  if (acao === 'inicio') { tela = 'home'; confirmandoNova = false; return render(); }
  if (acao === 'como-jogar') return document.getElementById('comoJogar').showModal();
  if (acao === 'ficha') { rascunho.valor = Number(alvo.dataset.valor); return atualizarAposta(); }
  if (acao === 'menos' || acao === 'mais') { const l = limites(); rascunho.valor = Math.min(l.max, Math.max(l.min, valorAtual() + (acao === 'mais' ? PASSO : -PASSO))); return atualizarAposta(); }
  if (acao === 'confirmar') return confirmar(alvo);
  if (acao === 'pular') { animacao?.pular(); return; }
  if (acao === 'revelar') { mostrarResultadoPlinko = false; return render(); }
  if (acao === 'responder') return responder(alvo.dataset.letra);
  if (acao === 'avancar') { if (aplicar(p => M.avancar(p))) { rascunho = { modo: rascunho.modo, valor: null }; if (partida.phase === 'zerado') registrar('saldo_zerado', { gameId: partida.gameId, rodada: partida.roundIndex + 1 }); render(); } return; }
  if (acao === 'recuperar') { if (aplicar(p => M.recuperar(p), { nome: 'recuperacao_gratuita' })) render(); return; }
  if (acao === 'encerrar') { if (aplicar(p => M.encerrar(p))) render(); return; }
  if (acao === 'compartilhar') return compartilhar();
  if (acao === 'copiar') return copiar();
  if (acao === 'aceitar-desafio') return aceitarDesafio();
  if (acao === 'recusar-desafio') { convitePendente = null; conviteProblema = ''; tela = 'home'; history.replaceState(null, '', location.pathname); return render(); }
  if (acao === 'criar-desafio') return criarDesafio();
  if (acao === 'convidar') return convidar();
}

function aoDigitar(e) {
  if (e.target.name === 'modo') { rascunho.modo = e.target.value; rascunho.valor = null; return atualizarAposta(true); }
  // o apelido é guardado sem redesenhar: redesenhar a cada tecla tiraria o foco do campo
  if (e.target.id === 'apelido') apelidoRascunho = e.target.value;
}

function limites() { return R.limitesAposta(partida.balance, rascunho.modo); }
function valorAtual() {
  const l = limites();
  if (!l) return 0;
  const sugerido = rascunho.valor ?? Math.round(partida.balance * 0.25);
  return Math.min(l.max, Math.max(l.min, sugerido));
}

function confirmar(botao) {
  const valor = valorAtual(), modo = rascunho.modo;
  botao.disabled = true;
  const ok = aplicar(p => M.confirmarAposta(p, { valor, modo }, geradorLivre()), { nome: 'aposta_confirmada', dados: { valor, modo, saldo: partida.balance } });
  if (!ok) { botao.disabled = false; return; }
  if (modo === 'plinko') registrar('plinko_sorteado', { gameId: partida.gameId, multiplicador: partida.multiplier });
  mostrarResultadoPlinko = modo === 'plinko';
  render();
}

function responder(letra) {
  app.querySelectorAll('button.alt').forEach(b => (b.disabled = true));
  const q = POR_ID.get(M.perguntaAtual(partida));
  if (!aplicar(p => M.responder(p, letra, q), { nome: 'resposta_registrada', dados: { letra } })) return;
  const r = partida.roundResults.at(-1);
  registrar(r.correct ? 'acerto' : 'erro', { gameId: partida.gameId, delta: r.delta });
  render();
}

// ------------------------------------------------------------------ desenho
/*
 * Mobile-first: cada fase tem um título curto, o conteúdo da decisão e uma barra de ação
 * grudada no rodapé da tela (sticky, dentro do fluxo: nunca cobre conteúdo).
 * Regras completas ficam no "Como jogar"; aqui vai uma instrução por momento.
 */
function render(mudarFoco = true) {
  animacao = null;
  if (tela === 'convite') {
    document.body.classList.remove('em-jogo');
    app.innerHTML = telaConvite();
    document.body.classList.toggle('com-barra', !!app.querySelector('.barra-acao'));
    if (mudarFoco) { (app.querySelector('[data-foco]') || app).focus({ preventScroll: true }); window.scrollTo(0, 0); }
    return;
  }
  const emJogo = !(tela === 'home' || !partida);
  document.body.classList.toggle('em-jogo', emJogo);
  if (!emJogo) app.innerHTML = telaHome();
  else {
    const f = partida.phase;
    app.innerHTML = placar() + (
      f === 'aposta' ? telaAposta() :
      f === 'plinko' || (f === 'pergunta' && mostrarResultadoPlinko) ? telaPlinko() :
      f === 'pergunta' ? telaPergunta() :
      f === 'resultado' ? telaResultado() :
      f === 'zerado' ? telaZerado() : telaFim());
    if (f === 'plinko') rodarPlinko();
    if (f === 'aposta') atualizarAposta(true);
  }
  document.body.classList.toggle('com-barra', !!app.querySelector('.barra-acao'));
  if (mudarFoco) { const t = app.querySelector('[data-foco]'); (t || app).focus({ preventScroll: true }); window.scrollTo(0, 0); }
}

const barra = conteudo => `<div class="barra-acao"><div class="barra-dentro">${conteudo}</div></div>`;

function telaHome() {
  const ativa = partida && partida.phase !== 'fim';
  const hist = S.historico().slice(0, 3);
  const fichas = `<svg class="fichas-deco" width="110" height="76" viewBox="0 0 130 90" aria-hidden="true"><g stroke="#1C1A17" stroke-width="3"><circle cx="40" cy="55" r="32" fill="#F6C419"/><circle cx="40" cy="55" r="22" fill="none" stroke-dasharray="6 5"/><circle cx="92" cy="40" r="32" fill="#E2512F"/><circle cx="92" cy="40" r="22" fill="none" stroke-dasharray="6 5"/></g></svg>`;
  return `<section class="home" aria-labelledby="tituloHome">
    <div class="cartaz-confia">
      <p class="selo-jogo">um jogo Matutar Games</p>
      <h1 class="logo-confia" id="tituloHome" tabindex="-1" data-foco>CONFIA<span>?</span></h1>
      <p class="premissa">Veja as respostas, aposte e só então descubra a pergunta.</p>
      ${fichas}
    </div>
    ${ativa && confirmandoNova ? `<div class="painel confirma-nova" role="group" aria-label="Começar outra partida">
        <p><b>Começar outra?</b> A partida atual será apagada.</p>
        <button class="btn btn-principal" data-acao="nova">Começar outra</button>
        <button class="btn" data-acao="cancelar-nova">Voltar</button></div>` : `
    <div class="acoes-home">
      ${ativa ? `<button class="btn btn-principal btn-modo" data-acao="continuar">Continuar<small>Rodada ${partida.roundIndex + 1} de ${partida.perguntas.length} · saldo ${partida.balance}</small></button>
        <button class="btn btn-modo" data-acao="nova">Nova partida<small>apaga a atual</small></button>`
      : `<button class="btn btn-principal btn-modo" data-acao="nova">Jogar<small>Partida rápida · 4 rodadas</small></button>`}
    </div>`}
    <p class="chamada">Você confia no que sabe?</p>
    ${hist.length ? `<section class="painel anteriores" aria-labelledby="tituloAnteriores"><h2 id="tituloAnteriores">Últimas partidas</h2><ol>${hist.map(h =>
      `<li><span>${new Date(h.em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span><span><b>${h.saldo}</b> pts · ${h.acertos}/${h.rodadas} acertos</span></li>`).join('')}</ol></section>` : ''}
  </section>`;
}

/**
 * Convite recebido por link.
 *
 * O que NÃO aparece aqui é a parte importante: nem as perguntas, nem os temas, nem as respostas
 * do amigo. Quem recebe vai jogar essas mesmas perguntas daqui a um clique, e qualquer pista
 * estragaria a partida. Só o nome, quantas rodadas e quanto ele fez.
 */
function telaConvite() {
  if (!convitePendente) {
    const recado = conviteProblema === 'perguntas'
      ? 'Este desafio usa perguntas que saíram de jogo. Não dá para abrir, mas dá para começar uma partida nova.'
      : 'O link chegou cortado. Aplicativos de mensagem às vezes quebram links compridos: peça para a pessoa enviar de novo.';
    return `<section class="convite" aria-labelledby="tituloConvite">
      <article class="painel">
        <h1 id="tituloConvite" tabindex="-1" data-foco>Este desafio não abre</h1>
        <p>${recado}</p>
      </article>
      ${barra(`<button class="btn btn-principal" data-acao="nova">Jogar uma partida</button>
        <button class="btn" data-acao="recusar-desafio">Ir para o início</button>`)}
    </section>`;
  }
  const d = convitePendente;
  const quem = d.apelido ? esc(d.apelido) : 'Alguém';
  return `<section class="convite" aria-labelledby="tituloConvite">
    <article class="carta">
      <div class="carta-topo"><span class="logo-mini">CONFIA?</span><span class="marca-hub">MATUTAR <span>GAMES</span></span></div>
      <div class="carta-corpo">
        <p class="selo-jogo">desafio por link</p>
        <h1 class="frase-final" id="tituloConvite" tabindex="-1" data-foco>${quem} te desafiou</h1>
        <p class="saldo-final">${d.saldo}<small>pontos</small></p>
        <p>Você vai jogar <b>as mesmas ${d.rodadas.length} perguntas</b>. As apostas ${quem === 'Alguém' ? 'dele' : 'de ' + quem} só aparecem no fim.</p>
        ${partida && partida.phase !== 'fim' ? `<p class="aviso-troca">Aceitar apaga a partida que você deixou na rodada ${partida.roundIndex + 1}.</p>` : ''}
      </div>
    </article>
    ${barra(`<button class="btn btn-principal" data-acao="aceitar-desafio">Aceitar desafio</button>
      <button class="btn-link" data-acao="recusar-desafio">Agora não</button>`)}
  </section>`;
}

/** Cabeçalho da partida: rodada, saldo e etapa numa faixa só. */
function placar() {
  const n = partida.perguntas.length;
  const casas = Array.from({ length: n }, (_, i) => {
    const r = partida.roundResults[i];
    const cls = r ? (r.correct ? 'acerto' : 'erro') : i === partida.roundIndex && partida.phase !== 'fim' ? 'atual' : '';
    return `<li class="${cls}"></li>`;
  }).join('');
  const fim = partida.phase === 'fim';
  const resumo = partida.roundResults.map((r, i) => `rodada ${i + 1} ${r.correct ? 'certa' : 'errada'}`).join(', ');
  return `<div class="placar">
      <div class="rodadas"><span class="rodadas-rotulo" aria-hidden="true">${fim ? 'Fim' : `Rodada ${partida.roundIndex + 1}/${n}`}</span>
        <ol class="casas" aria-label="${fim ? 'Fim de jogo' : `Rodada ${partida.roundIndex + 1} de ${n}`}${resumo ? '. ' + resumo : ''}">${casas}</ol></div>
      ${etapas()}
      <div class="saldo" aria-label="Saldo: ${pts(partida.balance)}"><small aria-hidden="true">saldo</small><b>${partida.balance}</b></div>
    </div>`;
}

/** Etapa atual da rodada: a aposta vem antes da pergunta. */
function etapas() {
  const f = partida.phase;
  if (!['aposta', 'plinko', 'pergunta', 'resultado'].includes(f)) return '<span class="etapas-vazio"></span>';
  const atual = f === 'aposta' || f === 'plinko' || mostrarResultadoPlinko ? 0 : f === 'pergunta' ? 1 : 2;
  const nomes = ['Aposta', 'Pergunta', 'Resultado'];
  return `<ol class="etapas" aria-label="Etapa">${nomes.map((n, i) =>
    `<li class="${i < atual ? 'feita' : i === atual ? 'agora' : ''}"${i === atual ? ' aria-current="step"' : ''}>${n}</li>`).join('')}</ol>`;
}

function listaAlternativas(q, modo) {
  const res = partida.phase === 'resultado' ? partida.roundResults.at(-1) : null;
  const itens = q.alternatives.map(a => {
    if (modo === 'ver') return `<li><div class="alt"><span class="letra" aria-hidden="true">${a.id}</span><span><span class="sr-only">${a.id}: </span>${esc(a.text)}</span></div></li>`;
    if (modo === 'responder') return `<li><button class="alt" data-acao="responder" data-letra="${a.id}"><span class="letra" aria-hidden="true">${a.id}</span><span><span class="sr-only">Alternativa ${a.id}: </span>${esc(a.text)}</span></button></li>`;
    const certa = a.id === q.correctAnswer, minha = a.id === res.answer;
    const cls = certa ? 'certa' : minha ? 'errada' : '';
    const marca = certa ? (minha ? '✓ Sua resposta' : '✓ Certa') : minha ? '✗ Sua resposta' : '';
    return `<li><div class="alt ${cls}"><span class="letra" aria-hidden="true">${a.id}</span><span><span class="sr-only">${a.id}: </span>${esc(a.text)}</span>${marca ? `<span class="marca">${marca}</span>` : ''}</div></li>`;
  }).join('');
  return `<ol class="alternativas ${modo === 'ver' ? 'so-ver' : modo === 'responder' ? 'responder' : ''}" aria-label="Alternativas">${itens}</ol>`;
}

const ICONE_CADEADO = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>`;

function telaAposta() {
  const q = POR_ID.get(M.perguntaAtual(partida));
  const plinkoOk = M.plinkoDisponivel(partida);
  if (!plinkoOk && rascunho.modo === 'plinko') rascunho.modo = 'seco';
  return `<h2 class="titulo-fase" tabindex="-1" data-foco>${ICONE_CADEADO} A pergunta vem depois.</h2>
    ${listaAlternativas(q, 'ver')}
    <section class="painel aposta" aria-labelledby="tituloAposta">
      <h3 id="tituloAposta">Quanto você aposta?</h3>
      <fieldset class="modos"><legend class="sr-only">Tipo de aposta</legend>
        <label class="modo"><input type="radio" name="modo" value="seco" ${rascunho.modo === 'seco' ? 'checked' : ''}><b>No seco</b><span>1×</span></label>
        <label class="modo"><input type="radio" name="modo" value="plinko" ${rascunho.modo === 'plinko' ? 'checked' : ''} ${plinkoOk ? '' : 'disabled aria-describedby="motivoPlinko"'}><b>Plinko</b><span>0,5× a 2×</span></label>
      </fieldset>
      ${plinkoOk ? '' : `<p class="motivo" id="motivoPlinko">Plinko libera com ${R.APOSTA_MINIMA * 2} pontos.</p>`}
      <div id="controleAposta"></div>
    </section>
    ${barra(`<button class="btn btn-principal" data-acao="confirmar" id="botaoConfirmar">Apostar</button>`)}`;
}

/** Fichas são o jeito principal de escolher; − e + ajustam de 5 em 5. Redesenha só o controle, sem perder o foco. */
function atualizarAposta() {
  const caixa = document.getElementById('controleAposta');
  if (!caixa) return;
  const l = limites(), v = valorAtual(), modo = rascunho.modo;
  const p = R.potencial(v, modo, null, MULTIPLICADORES.map(m => m.valor));
  const faixa = (a, b) => (a === b ? `${a}` : `${a} a ${b}`);
  const focado = document.activeElement?.dataset?.acao, focadoValor = document.activeElement?.dataset?.valor;
  caixa.innerHTML = `
    <div class="fichas" role="group" aria-label="Valor da aposta">${R.atalhos(partida.balance, modo).map(a =>
      `<button type="button" class="ficha ${a.max ? 'vmax' : 'v' + a.valor}" data-acao="ficha" data-valor="${a.valor}" aria-pressed="${a.valor === v}" aria-label="${a.max ? `Tudo, ${a.valor}` : a.valor} pontos"><span>${a.max ? 'MÁX' : a.valor}</span></button>`).join('')}</div>
    <div class="valor">
      <button class="passo" type="button" data-acao="menos" aria-label="Menos ${PASSO}" ${v <= l.min ? 'disabled' : ''}>−</button>
      <output id="valorAposta" aria-live="polite"><b>${v}</b> pontos</output>
      <button class="passo" type="button" data-acao="mais" aria-label="Mais ${PASSO}" ${v >= l.max ? 'disabled' : ''}>+</button>
    </div>
    ${modo === 'plinko' ? `<p class="chances" aria-label="Chances do Plinko: ${MULTIPLICADORES.map(m => `${rotuloMult(m.valor)} ${m.peso}%`).join(', ')}">${MULTIPLICADORES.map(m => `<span class="m${String(m.valor).replace('.', '')}">${rotuloMult(m.valor)} <b>${m.peso}%</b></span>`).join('')}</p>` : ''}
    <p class="potencial" aria-live="polite"><span class="ganha">Acertou <b>+${faixa(p.ganhoMin, p.ganhoMax)}</b></span><span class="perde">Errou <b>−${faixa(p.perdaMin, p.perdaMax)}</b></span></p>`;
  if (focado) caixa.querySelector(`[data-acao="${focado}"]${focadoValor ? `[data-valor="${focadoValor}"]` : ''}`)?.focus();
  document.getElementById('botaoConfirmar').textContent = modo === 'plinko' ? `Apostar ${v} no Plinko` : `Apostar ${pts(v)}`;
}

function telaPlinko() {
  const fim = partida.phase === 'pergunta';
  const v = R.pontosEmJogo(partida.betAmount, partida.multiplier);
  return `<h2 class="titulo-fase" tabindex="-1" data-foco>${fim ? `Deu ${rotuloMult(partida.multiplier)}!` : 'Lá vai a bolinha…'}</h2>
    <section class="painel plinko" aria-label="Plinko">
      ${svgTabuleiro(fim ? partida.plinko.casa : null)}
      ${fim ? `<p class="plinko-resultado" role="status">Sua aposta de ${partida.betAmount} agora vale <b>${v}</b></p>`
      : `<p class="plinko-nota">Já foi sorteado. A bolinha só mostra o resultado.</p>`}
    </section>
    ${barra(fim ? `<button class="btn btn-principal" data-acao="revelar">Ver pergunta</button>` : `<button class="btn" data-acao="pular">Pular animação</button>`)}`;
}

function rodarPlinko() {
  const svg = app.querySelector('.tabuleiro');
  const gameId = partida.gameId, rodada = partida.roundIndex;
  animacao = animarPlinko(svg, partida.plinko, { reduzir: reduzirMovimento() });
  animacao.terminou.then(() => {
    if (!partida || partida.gameId !== gameId || partida.roundIndex !== rodada || partida.phase !== 'plinko') return;
    if (aplicar(p => M.concluirPlinko(p))) { mostrarResultadoPlinko = true; render(); anunciar(`Deu ${rotuloMult(partida.multiplier)}.`); }
  });
}

function telaPergunta() {
  const q = POR_ID.get(M.perguntaAtual(partida));
  const v = R.pontosEmJogo(partida.betAmount, partida.multiplier);
  const plinko = partida.betMode === 'plinko' ? ` <span class="risco-mult">Plinko ${rotuloMult(partida.multiplier)}</span>` : '';
  return `<p class="risco">Valendo <b>${v}</b>${plinko}</p>
    <h2 class="enunciado" tabindex="-1" data-foco>${esc(q.question)}</h2>
    ${listaAlternativas(q, 'responder')}`;
}

function telaResultado() {
  const q = POR_ID.get(M.perguntaAtual(partida));
  const r = partida.roundResults.at(-1);
  const ultima = M.ultimaRodada(partida);
  const certa = q.alternatives.find(a => a.id === q.correctAnswer);
  const minha = q.alternatives.find(a => a.id === r.answer);
  const alt = (a, cls, marca) => `<div class="alt ${cls}"><span class="letra" aria-hidden="true">${a.id}</span><span><span class="sr-only">${a.id}: </span>${esc(a.text)}</span><span class="marca">${marca}</span></div>`;
  return `<div class="veredito ${r.correct ? 'acerto' : 'erro'}" role="status">
      <span class="icone" aria-hidden="true">${r.correct ? '✓' : '✗'}</span>
      <span class="veredito-texto"><span tabindex="-1" data-foco>${r.correct ? 'Acertou!' : 'Errou.'} <span class="delta">${sinal(r.delta)} ${Math.abs(r.delta) === 1 ? 'ponto' : 'pontos'}</span></span>
        <small class="conta" aria-label="Saldo de ${r.saldoAntes} para ${r.saldoDepois}">Saldo ${r.saldoAntes} → <b>${r.saldoDepois}</b></small></span></div>
    <section class="gabarito" aria-label="Resposta certa">
      <p class="gabarito-pergunta">${esc(q.question)}</p>
      ${alt(certa, 'certa', r.correct ? '✓ Sua resposta' : '✓ Certa')}
      ${r.correct ? '' : alt(minha, 'errada', '✗ Sua resposta')}
      <p class="gabarito-explica">${esc(q.explanation)}</p>
      <p class="fonte">${naoRevisadaDeTeste(q) ? '<span class="selo-teste">Pergunta de teste, sem revisão editorial</span> ' : ''}Fonte: ${q.sources.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.titulo)}</a>`).join(' · ')}</p>
    </section>
    ${barra(`<button class="btn btn-principal" data-acao="avancar">${ultima ? 'Ver resultado' : 'Próxima rodada'}</button>`)}`;
}

function telaZerado() {
  const anuncioOk = anuncios.estado() === 'disponivel' && !partida.adRecoveryUsed;
  const faltam = partida.perguntas.length - partida.roundIndex - 1;
  return `<section class="painel zerado" aria-labelledby="tituloZerado">
    <h2 id="tituloZerado" tabindex="-1" data-foco>Zerou!</h2>
    <p>${faltam === 1 ? 'Falta 1 pergunta.' : `Faltam ${faltam} perguntas.`} Pegue ${R.RECUPERACAO_GRATUITA} pontos e continue.</p>
    <button class="btn btn-principal" data-acao="recuperar">Pegar ${R.RECUPERACAO_GRATUITA} pontos</button>
    ${anuncioOk ? '<button class="btn" data-acao="anuncio">Ver um anúncio e ganhar mais 20</button>' : ''}
    <button class="btn" data-acao="encerrar">Encerrar partida</button>
  </section>`;
}

/** Frase do fim: comemora ou consola, sem culpar quem jogou. */
function fraseFinal(r) {
  if (r.acertos === r.rodadasJogadas && r.rodadasJogadas === r.totalRodadas) return r.saldoFinal >= 200 ? 'Gabaritou com confiança!' : 'Gabaritou!';
  if (r.saldoFinal >= 200) return 'O saldo mais que dobrou!';
  if (r.saldoFinal > 100) return 'Saiu no lucro!';
  if (r.saldoFinal === 100) return 'Empatou com a banca.';
  if (r.saldoFinal === 0) return 'Zerou, mas aprendeu um monte.';
  return r.acertos >= r.rodadasJogadas / 2 ? 'Acertou bastante. O saldo fica para a próxima.' : 'Hoje não foi. Bora de novo?';
}

function telaFim() {
  const r = M.resumo(partida);
  const linha = partida.roundResults.map(x => `<span aria-hidden="true">${x.correct ? '✅' : '❌'}</span>`).join('');
  return `<section class="fim" aria-labelledby="tituloFim">
    <article class="carta">
      <div class="carta-topo"><span class="logo-mini">CONFIA?</span><span class="marca-hub">MATUTAR <span>GAMES</span></span></div>
      <div class="carta-corpo">
        <h2 class="frase-final" id="tituloFim" tabindex="-1" data-foco>${esc(fraseFinal(r))}</h2>
        <p class="saldo-final">${r.saldoFinal}<small>pontos</small></p>
        <p><b>${r.acertos} de ${r.rodadasJogadas}</b> acertos${r.encerradaAntes ? ` · parou na rodada ${r.rodadasJogadas}` : ''}</p>
        <p class="linha-rodadas" aria-label="${partida.roundResults.map((x, i) => `rodada ${i + 1} ${x.correct ? 'certa' : 'errada'}`).join(', ')}">${linha}</p>
        <dl class="estatisticas">
          <div><dt>Maior ganho</dt><dd>+${r.maiorGanho}</dd></div>
          <div><dt>Maior perda</dt><dd>−${r.maiorPerda}</dd></div>
          <div><dt>Plinko</dt><dd>${r.usosPlinko}×</dd></div>
          <div><dt>Recuperações</dt><dd>${r.recuperacoes}</dd></div>
        </dl>
      </div>
    </article>
    ${partida.convite ? comparativo() : ''}
    ${desafiarAmigo()}
    <div class="acoes-fim">
      <button class="btn btn-principal" data-acao="compartilhar">Compartilhar resultado</button>
      <p class="status-copia" id="statusCopia" role="status"></p>
      <textarea class="texto-compartilhar" id="textoCompartilhar" readonly hidden aria-label="Texto para compartilhar"></textarea>
      <button class="btn" data-acao="nova">Jogar de novo</button>
      <button class="btn-link" data-acao="inicio">Voltar ao início</button>
    </div>
  </section>`;
}

/** O acerto do amigo sai do gabarito daqui, nunca do link: assim o convite não tem como mentir. */
const acertouNoConvite = r => {
  const q = POR_ID.get(r.perguntaId);
  return !!q && r.answer === q.correctAnswer;
};

const comoApostou = r => `${r.betAmount}${r.betMode === 'plinko' ? ' no Plinko' : ''}`;

/**
 * Comparação lado a lado, só no fim da partida. Durante o jogo nada do amigo aparece: ver que
 * ele foi de máximo enviesaria a sua aposta, e a graça do jogo é decidir sozinho.
 */
function comparativo() {
  const d = partida.convite;
  const quem = d.apelido ? esc(d.apelido) : 'Quem desafiou';
  const meu = partida.balance;
  const linhas = d.rodadas.map((r, i) => {
    const meuR = partida.roundResults[i];
    const dele = acertouNoConvite(r);
    return `<tr>
      <th scope="row">${i + 1}</th>
      <td>${meuR ? `${comoApostou(meuR)} · <b>${meuR.correct ? 'acertou' : 'errou'}</b>` : '—'}</td>
      <td>${comoApostou(r)} · <b>${dele ? 'acertou' : 'errou'}</b></td>
    </tr>`;
  }).join('');
  const veredito = meu > d.saldo ? `Você passou ${quem} por ${meu - d.saldo} ${meu - d.saldo === 1 ? 'ponto' : 'pontos'}.`
    : meu < d.saldo ? `${quem} fez ${d.saldo - meu} a mais que você.`
    : 'Deu empate, ponto a ponto.';
  return `<section class="painel comparativo" aria-labelledby="tituloComparativo">
    <h2 id="tituloComparativo">Como cada um apostou</h2>
    <p class="veredito">${veredito}</p>
    <table class="tabela-comparativo">
      <caption class="sr-only">Comparação das apostas, rodada a rodada</caption>
      <thead><tr><th scope="col"><span class="sr-only">Rodada</span></th><th scope="col">Você<br><b>${meu}</b></th><th scope="col">${quem}<br><b>${d.saldo}</b></th></tr></thead>
      <tbody>${linhas}</tbody>
    </table>
  </section>`;
}

/**
 * Criar um desafio a partir desta partida. O link só é montado quando a pessoa pede.
 *
 * Aparece também para quem acabou de jogar um desafio recebido, e isso é de propósito: a pessoa
 * viu que perdeu por oitenta pontos e o impulso de revidar é logo ali. Sem este bloco a corrente
 * morria em quem recebeu, que é justamente onde ela continuaria sozinha.
 */
function desafiarAmigo() {
  const revanche = !!partida.convite;
  const quem = revanche && partida.convite.apelido ? esc(partida.convite.apelido) : '';
  return `<section class="painel desafiar" aria-labelledby="tituloDesafiar">
    <h2 id="tituloDesafiar">${revanche ? 'Desafiar de volta' : 'Desafiar um amigo'}</h2>
    <p>${revanche
      ? `Manda estas mesmas perguntas para ${quem || 'quem te desafiou'} ou para outra pessoa. As suas apostas só aparecem no fim.`
      : 'Ele joga estas mesmas perguntas e descobre no fim como você apostou.'}</p>
    <label class="campo-apelido" for="apelido">Seu nome ou apelido
      <input type="text" id="apelido" maxlength="16" autocomplete="nickname" placeholder="Como você quer aparecer" value="${esc(apelidoRascunho)}">
    </label>
    ${linkCriado
      ? `<button class="btn btn-principal" data-acao="convidar">${revanche ? 'Mandar a revanche' : 'Convidar um amigo'}</button>`
      : `<button class="btn btn-principal" data-acao="criar-desafio">Criar link de desafio</button>`}
    <p class="status-copia" id="statusDesafio" role="status"></p>
  </section>`;
}

// ------------------------------------------------------------------ compartilhar
function texto() {
  const url = 'https://matutargames.com.br/confia/'; // endereço oficial: prévias não viram link compartilhado
  return textoCompartilhar(partida, { url });
}
// Padrão Matutar Games: janela nativa no celular; sem ela, copia; se nada funcionar, o texto aparece selecionado.
// Cancelar não conta como compartilhado, e o evento só é registrado depois que a ação deu certo.
function avisar(txt, tipo = '') { const st = document.getElementById('statusCopia'); st.className = 'status-copia' + (tipo ? ' ' + tipo : ''); st.textContent = txt; }
async function compartilhar() {
  const t = texto();
  avisar('');
  if (navigator.share) {
    try { await navigator.share({ text: t }); avisar('Resultado compartilhado!', 'ok'); registrar('resultado_compartilhado', { gameId: partida.gameId, via: 'nativo' }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  copiar(t);
}
async function copiar(t) {
  try { await navigator.clipboard.writeText(t); avisar('Resultado copiado!', 'ok'); registrar('resultado_compartilhado', { gameId: partida.gameId, via: 'copia' }); }
  catch {
    const ta = document.getElementById('textoCompartilhar');
    ta.value = t; ta.hidden = false; ta.style.height = ta.scrollHeight + 4 + 'px'; ta.focus(); ta.select();
    avisar('Não deu para copiar. Copie o texto abaixo.', 'falhou');
  }
}

// ------------------------------------------------------------------ desafio por link
function avisarDesafio(txt, tipo = '') {
  const st = document.getElementById('statusDesafio');
  if (st) { st.className = 'status-copia' + (tipo ? ' ' + tipo : ''); st.textContent = txt; }
}

/** Monta o link a partir desta partida. O endereço é sempre o oficial: prévia não vira convite. */
function criarDesafio() {
  const r = M.resumo(partida);
  const texto = empacotar({
    apelido: apelidoRascunho,
    saldo: r.saldoFinal,
    rodadas: partida.roundResults.map(x => ({
      perguntaId: x.perguntaId, betAmount: x.betAmount, betMode: x.betMode, multiplier: x.multiplier, answer: x.answer,
    })),
  });
  linkCriado = enderecoDoDesafio(new URL('https://matutargames.com.br/confia/'), texto);
  registrar('desafio_criado', { gameId: partida.gameId, rodadas: partida.roundResults.length });
  render(false);
  avisarDesafio('Link pronto. Agora é só mandar.', 'ok');
}

/**
 * Manda o convite. O link cru não aparece na tela de propósito: no Duelo ele ocupava a tela
 * inteira e assustava. Só aparece se não houver nem compartilhamento nativo nem cópia.
 */
async function convidar() {
  const quem = apelidoLimpo(apelidoRascunho);
  const r = M.resumo(partida);
  const msg = `${quem ? quem + ' fez' : 'Fiz'} ${r.saldoFinal} pontos no Confia? e te desafiou com as mesmas ${partida.roundResults.length} perguntas.\n\n${linkCriado}`;
  avisarDesafio('');
  if (navigator.share) {
    try { await navigator.share({ text: msg }); avisarDesafio('Convite enviado!', 'ok'); registrar('desafio_enviado', { gameId: partida.gameId, via: 'nativo' }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(msg); avisarDesafio('Convite copiado. É só colar na conversa.', 'ok'); registrar('desafio_enviado', { gameId: partida.gameId, via: 'copia' }); }
  catch {
    const ta = document.getElementById('textoCompartilhar');
    if (ta) { ta.value = msg; ta.hidden = false; ta.style.height = ta.scrollHeight + 4 + 'px'; ta.focus(); ta.select(); }
    avisarDesafio('Não deu para copiar. Copie o texto abaixo.', 'falhou');
  }
}

iniciar();
