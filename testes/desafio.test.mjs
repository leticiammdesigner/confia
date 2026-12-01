// Codec do desafio por link. Rodar: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { empacotar, desempacotar, apelidoLimpo, enderecoDoDesafio, desafioDoEndereco, VERSAO_DESAFIO } from '../js/motor/desafio.js';
import { BANCO } from '../js/dados/banco.js';

const PARTIDA = {
  apelido: 'Leticia',
  saldo: 275,
  rodadas: [
    { perguntaId: 'Q001', betAmount: 25, betMode: 'seco', multiplier: 1, answer: 'A' },
    { perguntaId: 'cin-001', betAmount: 50, betMode: 'plinko', multiplier: 1.75, answer: 'D' },
    { perguntaId: 'Q002', betAmount: 100, betMode: 'seco', multiplier: 1, answer: 'B' },
    { perguntaId: 'mus-001', betAmount: 10, betMode: 'plinko', multiplier: 0.5, answer: 'C' },
  ],
};

test('o que entra é o que sai', () => {
  const lido = desempacotar(empacotar(PARTIDA));
  assert.equal(lido.apelido, 'Leticia');
  assert.equal(lido.saldo, 275);
  assert.deepEqual(lido.rodadas, PARTIDA.rodadas);
});

test('o link cabe numa mensagem e é bem menor que o do Duelo', () => {
  const texto = empacotar(PARTIDA);
  const link = enderecoDoDesafio(new URL('https://matutargames.com.br/confia/'), texto);
  assert.ok(link.length < 160, 'link com ' + link.length + ' caracteres');
  assert.ok(/^https:\/\/matutargames\.com\.br\/confia\/#d=[A-Za-z0-9_-]+$/.test(link), link);
});

test('o link não entrega o gabarito a olho nu', () => {
  const texto = empacotar(PARTIDA);
  // as respostas do amigo não podem aparecer como letras soltas e legíveis no endereço
  assert.ok(!/"A"|'A'|answer|resposta/i.test(texto));
  assert.ok(!PARTIDA.rodadas.every((r) => texto.includes(r.answer + ',')));
});

test('as perguntas viajam por id, não por posição no banco', () => {
  const texto = empacotar(PARTIDA);
  const lido = desempacotar(texto);
  // o teste do formato: todo id lido tem que existir no banco tal como foi gravado
  for (const r of lido.rodadas) assert.ok(BANCO.some((q) => q.id === r.perguntaId), r.perguntaId);
  // e o id precisa estar nos bytes, senão alguém trocou por índice em algum momento
  const cru = Buffer.from(texto.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1');
  for (const r of PARTIDA.rodadas) assert.ok(cru.includes(r.perguntaId), r.perguntaId);
});

test('link cortado, adulterado ou de outra versão devolve null em vez de quebrar', () => {
  const texto = empacotar(PARTIDA);
  for (const ruim of [
    '', 'não é base64 nenhum', texto.slice(0, 10), texto.slice(0, texto.length - 4),
    texto + 'AAAA',                      // sobra no fim
    btoa(String.fromCharCode(99, 1, 65)).replace(/=+$/, ''),   // versão desconhecida
  ]) {
    assert.equal(desempacotar(ruim), null, JSON.stringify(ruim).slice(0, 30));
  }
});

test('pergunta repetida no link é recusada: não existe partida assim', () => {
  const repetida = { ...PARTIDA, rodadas: [PARTIDA.rodadas[0], PARTIDA.rodadas[0], PARTIDA.rodadas[2], PARTIDA.rodadas[3]] };
  assert.equal(desempacotar(empacotar(repetida)), null);
});

test('apelido: corta pelos bytes e sobrevive a acento e emoji', () => {
  assert.equal(apelidoLimpo('  Letícia   Martins  '), 'Letícia Martins');
  const longo = apelidoLimpo('Maria das Graças Aparecida de Souza');
  assert.ok(new TextEncoder().encode(longo).length <= 16, longo);
  // um acento cortado ao meio viraria caractere inválido; não pode sobrar lixo no fim
  assert.ok(!longo.endsWith('�'), longo);
  const lido = desempacotar(empacotar({ ...PARTIDA, apelido: 'Letícia 🐐' }));
  assert.ok(lido && !lido.apelido.includes('�'), lido && lido.apelido);
});

test('apelido vazio não impede o desafio de abrir', () => {
  const lido = desempacotar(empacotar({ ...PARTIDA, apelido: '' }));
  assert.equal(lido.apelido, '');
  assert.equal(lido.rodadas.length, 4);
});

test('valores extremos de aposta e saldo não estouram o formato', () => {
  const extremo = {
    apelido: 'X', saldo: 99999,
    rodadas: [{ perguntaId: 'Q001', betAmount: 99999, betMode: 'seco', multiplier: 2, answer: 'D' }],
  };
  const lido = desempacotar(empacotar(extremo));
  assert.equal(lido.saldo, 65535);
  assert.equal(lido.rodadas[0].betAmount, 65535);
  assert.equal(lido.rodadas[0].multiplier, 2);
});

test('o endereço do desafio ignora query e hash do que já estava aberto', () => {
  const local = new URL('https://matutargames.com.br/confia/?v=4#algo');
  assert.equal(enderecoDoDesafio(local, 'ABC'), 'https://matutargames.com.br/confia/#d=ABC');
});

test('lê o convite do endereço, e só dele', () => {
  const texto = empacotar(PARTIDA);
  assert.equal(desafioDoEndereco('#d=' + texto).apelido, 'Leticia');
  for (const outro of ['', '#', '#outra-coisa', '#d=', '#dd=' + texto]) {
    assert.equal(desafioDoEndereco(outro), null, outro.slice(0, 20));
  }
});

test('o acerto não é gravado: ele sai do gabarito de quem recebe', () => {
  const texto = empacotar(PARTIDA);
  const lido = desempacotar(texto);
  for (const r of lido.rodadas) {
    assert.ok(!('correct' in r), 'o link não pode afirmar acerto');
    const q = BANCO.find((x) => x.id === r.perguntaId);
    assert.ok(q, r.perguntaId);
    assert.equal(typeof (r.answer === q.correctAnswer), 'boolean');
  }
});

test('a versão está declarada e viaja no primeiro byte', () => {
  const cru = Buffer.from(empacotar(PARTIDA).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  assert.equal(cru[0], VERSAO_DESAFIO);
});
