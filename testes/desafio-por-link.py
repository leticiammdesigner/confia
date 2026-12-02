"""Desafio por link: a partida inteira viaja no endereço e a comparação só aparece no fim.

Faz o ciclo que a jogadora faz pelo WhatsApp: joga uma partida de verdade, cria o convite, abre
o link num navegador limpo, joga as mesmas perguntas e confere a comparação final.

Duas coisas são cobradas com cuidado especial, porque são as que estragam o jogo se vazarem:
  - a tela de convite não pode mostrar pergunta, tema nem resposta do amigo
  - durante a partida, nada do amigo pode aparecer: a comparação é só no fim

Uso:  python3 -m http.server 8797   (na raiz do repositório)
      python3 testes/desafio-por-link.py http://localhost:8797
"""
import re, sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip('/') if len(sys.argv) > 1 else 'http://localhost:8797'
res = []
def ok(n, c, x=''):
    res.append(bool(c)); print(('OK  ' if c else 'FALHA ') + n + (' · ' + str(x) if not c and x != '' else ''))

def estado(pg):
    return pg.evaluate("JSON.parse(localStorage.getItem('confia:partida:v1'))")

def gabarito(pg, qid):
    return pg.evaluate("import('./js/dados/banco.js').then(m=>m.BANCO.find(q=>q.id==='%s').correctAnswer)" % qid)

def jogar_ate_o_fim(pg, acertar=True, voltas=14):
    """Aposta o mínimo e responde. acertar=False responde de propósito uma letra errada."""
    for _ in range(voltas):
        if pg.locator('[data-acao=compartilhar]').count(): return
        fichas = pg.locator('[data-acao=ficha]')
        if fichas.count(): fichas.first.click(); pg.wait_for_timeout(90)
        if pg.locator('#botaoConfirmar').count(): pg.click('#botaoConfirmar'); pg.wait_for_timeout(380)
        if pg.locator('[data-acao=pular]').count(): pg.click('[data-acao=pular]'); pg.wait_for_timeout(260)
        if pg.locator('[data-acao=revelar]').count(): pg.click('[data-acao=revelar]'); pg.wait_for_timeout(360)
        alt = pg.locator('button.alt')
        if alt.count():
            e = estado(pg)
            certa = gabarito(pg, e['perguntas'][e['roundIndex']]) if e else 'A'
            letra = certa if acertar else next(l for l in 'ABCD' if l != certa)
            pg.click('button.alt[data-letra=%s]' % letra); pg.wait_for_timeout(280)
        if pg.locator('[data-acao=avancar]').count(): pg.click('[data-acao=avancar]'); pg.wait_for_timeout(280)

with sync_playwright() as p:
    b = p.chromium.launch()

    # ---------------- quem desafia: joga e cria o link ----------------
    ctx = b.new_context(viewport={'width': 390, 'height': 844})
    ctx.add_init_script("""
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      navigator.clipboard.writeText = (t) => { window.__copiado = t; return Promise.resolve(); };
    """)
    pg = ctx.new_page()
    erros = []
    pg.on('pageerror', lambda e: erros.append(str(e)))
    pg.goto(BASE + '/', wait_until='networkidle')
    pg.wait_for_timeout(600)

    pg.click('[data-acao=nova]')
    pg.wait_for_timeout(500)
    jogar_ate_o_fim(pg, acertar=True)
    ok('a partida chega ao fim', pg.locator('[data-acao=compartilhar]').count() == 1)

    minhas = [r['perguntaId'] for r in (estado(pg) or {}).get('roundResults', [])]
    meu_saldo = (estado(pg) or {}).get('balance')
    ok('guardei as perguntas da partida para comparar depois', len(minhas) >= 4, minhas)

    ok('a partida comum oferece desafiar um amigo', pg.locator('#apelido').count() == 1)
    ok('a partida comum não mostra comparativo', pg.locator('.comparativo').count() == 0)

    pg.fill('#apelido', 'Leticia')
    pg.click('[data-acao=criar-desafio]')
    pg.wait_for_timeout(500)
    ok('o apelido digitado continua no campo depois de criar o link',
       pg.input_value('#apelido') == 'Leticia', pg.input_value('#apelido'))
    ok('o link cru não aparece na tela', '#d=' not in (pg.text_content('.desafiar') or ''))
    ok('aparece o botão de convidar', pg.locator('[data-acao=convidar]').count() == 1)

    pg.click('[data-acao=convidar]')
    pg.wait_for_timeout(400)
    copiado = pg.evaluate("() => window.__copiado || ''")
    link = next((w for w in copiado.split() if '#d=' in w), '')
    ok('convidar monta a mensagem com o link', link.startswith('https://') and '#d=' in link, copiado[:90])
    ok('o convite diz o apelido e os pontos', 'Leticia' in copiado and str(meu_saldo) in copiado, copiado[:90])
    ok('o link inteiro cabe numa mensagem', 0 < len(link) < 300, len(link))
    print('    tamanho do link: %d caracteres' % len(link))
    ok('o link aponta para o endereço oficial, não para a prévia',
       link.startswith('https://matutargames.com.br/confia/#d='), link[:60])
    ok('criar e enviar o convite não gerou erro de script', not erros, erros[:2])

    # a resposta do amigo não pode estar legível no endereço
    payload = link.split('#d=')[1] if '#d=' in link else ''
    ok('o link não traz as respostas em texto legível',
       not re.search(r'(answer|resposta|correct)', payload, re.I), payload[:40])

    # ---------------- quem recebe: navegador limpo ----------------
    ctx2 = b.new_context(viewport={'width': 390, 'height': 844})
    ctx2.add_init_script("""
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      navigator.clipboard.writeText = (t) => { window.__copiado = t; return Promise.resolve(); };
    """)
    outra = ctx2.new_page()
    erros2 = []
    outra.on('pageerror', lambda e: erros2.append(str(e)))
    local = BASE + '/#d=' + payload
    outra.goto(local, wait_until='networkidle')
    outra.wait_for_timeout(800)

    ok('o link abre direto na tela de convite', outra.locator('.convite').count() == 1)
    titulo = (outra.text_content('#tituloConvite') or '').strip()
    ok('o convite mostra quem desafiou', 'Leticia' in titulo, titulo)
    ok('o convite mostra os pontos de quem desafiou',
       str(meu_saldo) in (outra.text_content('.convite') or ''), meu_saldo)
    ok('abrir o convite não gerou erro de script', not erros2, erros2[:2])

    # o que o convite NÃO pode mostrar
    texto_convite = (outra.text_content('.convite') or '')
    enunciados = outra.evaluate("""(ids) => import('./js/dados/banco.js').then(m =>
      ids.map(id => m.BANCO.find(q => q.id === id)).filter(Boolean)
         .map(q => ({ pergunta: q.question, tema: q.apparentCategory, alts: q.alternatives.map(a => a.text) })))""", minhas)
    vazou = []
    for q in enunciados:
        if q['pergunta'][:25] in texto_convite: vazou.append('enunciado')
        if q['tema'] and q['tema'] in texto_convite: vazou.append('tema ' + q['tema'])
        for t in q['alts']:
            if len(t) > 6 and t in texto_convite: vazou.append('alternativa ' + t[:20])
    ok('o convite não vaza enunciado, tema nem alternativa', not vazou, vazou[:3])

    outra.click('[data-acao=aceitar-desafio]')
    outra.wait_for_timeout(600)
    ok('aceitar começa a partida', outra.locator('#botaoConfirmar').count() == 1 or outra.locator('[data-acao=ficha]').count() > 0)
    recebidas = [q for q in (estado(outra) or {}).get('perguntas', [])]
    ok('quem recebe joga exatamente as mesmas perguntas', recebidas == minhas, (recebidas, minhas))

    # recarregar no meio tem que continuar a partida, não voltar para a tela de convite: o #d=
    # fica no histórico do navegador e, sem limpar o endereço, o progresso ia embora
    ok('aceitar tira o convite do endereço', '#d=' not in outra.url, outra.url[-40:])
    antes_do_reload = (estado(outra) or {}).get('roundIndex')
    outra.reload(wait_until='networkidle')
    outra.wait_for_timeout(700)
    ok('recarregar no meio continua a partida, sem voltar ao convite',
       outra.locator('.convite').count() == 0 and (estado(outra) or {}).get('roundIndex') == antes_do_reload,
       (outra.locator('.convite').count(), antes_do_reload))
    ok('e a partida recarregada continua sendo a do desafio',
       (estado(outra) or {}).get('convite', {}).get('apelido') == 'Leticia',
       (estado(outra) or {}).get('convite'))
    if outra.locator('[data-acao=continuar]').count(): outra.click('[data-acao=continuar]'); outra.wait_for_timeout(400)

    # durante a partida nada do amigo pode aparecer
    corpo = (outra.text_content('#app') or '')
    ok('durante a partida o comparativo não aparece', outra.locator('.comparativo').count() == 0)
    ok('durante a partida o jogo não mostra as apostas do amigo',
       'Leticia' not in corpo or 'apostou' not in corpo, corpo[:80])

    # este jogador erra de propósito: assim o comparativo tem os dois lados
    jogar_ate_o_fim(outra, acertar=False)
    ok('a partida do desafio chega ao fim', outra.locator('[data-acao=compartilhar]').count() == 1)
    ok('no fim aparece o comparativo', outra.locator('.comparativo').count() == 1)

    tabela = (outra.text_content('.tabela-comparativo') or '')
    ok('o comparativo tem uma linha por rodada',
       len(outra.locator('.tabela-comparativo tbody tr').all()) == len(minhas),
       len(outra.locator('.tabela-comparativo tbody tr').all()))
    ok('o comparativo mostra os dois lados', 'acertou' in tabela and 'errou' in tabela, tabela[:80])
    ok('o comparativo nomeia quem desafiou',
       'Leticia' in (outra.text_content('.comparativo') or ''))
    veredito = (outra.text_content('.veredito') or '').strip()
    ok('o comparativo diz quem ganhou', len(veredito) > 10, veredito)
    # quem recebeu errou tudo de propósito, então quem desafiou tem que estar na frente
    ok('o veredito reflete o resultado real', 'Leticia' in veredito and 'a mais' in veredito, veredito)

    # A primeira versão não oferecia revanche, e isso cortava a corrente em quem recebeu:
    # a pessoa vê que perdeu e o impulso de revidar morre numa tela sem botão.
    ok('quem recebeu o desafio pode revidar na mesma tela', outra.locator('#apelido').count() == 1)
    ok('o bloco de revanche fala em desafiar de volta',
       'de volta' in (outra.text_content('.desafiar') or ''), (outra.text_content('.desafiar') or '')[:60])
    ok('a revanche nomeia quem desafiou', 'Leticia' in (outra.text_content('.desafiar') or ''))
    outra.fill('#apelido', 'Amiga')
    outra.click('[data-acao=criar-desafio]')
    outra.wait_for_timeout(400)
    outra.click('[data-acao=convidar]')
    outra.wait_for_timeout(400)
    revanche = outra.evaluate("() => window.__copiado || ''")
    link2 = next((w for w in revanche.split() if '#d=' in w), '')
    ok('a revanche gera um link novo, diferente do recebido', link2 and link2 != link, link2[:50])
    ok('o link da revanche leva o novo apelido', 'Amiga' in revanche, revanche[:70])
    ok('a partida do desafio não gerou erro de script', not erros2, erros2[:2])

    # ---------------- link cortado e link de pergunta aposentada ----------------
    cortado = ctx2.new_page()
    err3 = []
    cortado.on('pageerror', lambda e: err3.append(str(e)))
    cortado.goto(BASE + '/#d=' + payload[:len(payload) - 12], wait_until='networkidle')
    cortado.wait_for_timeout(700)
    t3 = (cortado.text_content('#tituloConvite') or '').strip()
    ok('link cortado avisa em vez de quebrar', t3 == 'Este desafio não abre', t3)
    ok('link cortado explica o que fazer', 'cortado' in (cortado.text_content('.convite') or ''))
    ok('link cortado oferece jogar assim mesmo', cortado.locator('[data-acao=nova]').count() == 1)
    ok('link cortado não derruba o script', not err3, err3[:2])

    # um link legítimo, mas com pergunta que saiu de jogo depois
    aposentada = ctx2.new_page()
    err4 = []
    aposentada.on('pageerror', lambda e: err4.append(str(e)))
    aposentada.goto(BASE + '/', wait_until='networkidle')
    fora = aposentada.evaluate("""() => import('./js/motor/desafio.js').then(d => d.empacotar({
      apelido: 'Fulano', saldo: 100,
      rodadas: ['R010', 'Q001', 'Q002', 'Q003'].map(id => ({ perguntaId: id, betAmount: 10, betMode: 'seco', multiplier: 1, answer: 'A' })),
    }))""")
    # muda só o hash com a página já aberta: é o caso de quem clica no link estando no jogo
    aposentada.evaluate("(h) => { location.hash = h; }", '#d=' + fora)
    aposentada.wait_for_timeout(800)
    ok('convite que chega com o jogo já aberto é percebido', aposentada.locator('.convite').count() == 1)
    ok('desafio com pergunta fora de jogo avisa em vez de quebrar',
       (aposentada.text_content('#tituloConvite') or '').strip() == 'Este desafio não abre')
    ok('e explica que a pergunta saiu de jogo',
       'saíram de jogo' in (aposentada.text_content('.convite') or ''),
       (aposentada.text_content('.convite') or '')[:80])
    ok('não derruba o script', not err4, err4[:2])

    b.close()

print('%d de %d OK' % (sum(res), len(res)))
sys.exit(0 if all(res) else 1)
