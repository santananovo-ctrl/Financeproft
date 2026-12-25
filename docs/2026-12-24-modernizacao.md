# Modernização do Profit First

## Por quê
Ver para onde vai o dinheiro e quanto separar em cada conta, num lugar só, sem digitar tudo à mão.

## Decisões
- Mantém Firebase Auth, Firestore, o projeto `financeproft` e o formato dos dados (`users/{uid}/...`). Nada antigo precisa migrar.
- Continua site estático, sem build. `index.html` + `css/app.css` + módulos:
  - `js/core.mjs`: cálculos puros (datas, dívida, distribuição, semana, categorias).
  - `js/importar.mjs`: leitura de OFX, CSV (Nubank, Inter) e PDF do BTG (extrato e fatura).
  - `js/frase.mjs`: leitor de frases do lançamento rápido e do WhatsApp.
  - `js/config.mjs`: endereço do site e chaves públicas do Firebase.
  - `js/app.mjs`: tela e Firestore.
- O agente do WhatsApp fica em `agente/` e roda no computador. Desenho e decisões em `2026-12-24-whatsapp-e-voz.md`.
- O agente é determinístico e roda no navegador: extratos não são enviados a nenhum serviço. Para o Firestore vão só os lançamentos confirmados e o que a pessoa ensinar na revisão (a categoria de um nome de lugar e os nomes das próprias contas), mesmo que a linha tenha sido desmarcada.
- O repositório é público. Lançamentos, tetos, nomes e regras pessoais ficam em `dados/` (fora do git) ou no banco.

## Regras de negócio
- Pagamento de fatura e Pix entre contas próprias são `Transferência`, não gasto. As compras entram pela fatura do cartão.
- Estorno é `Despesa` negativa: abate a categoria, não vira receita.
- No OFX de cartão, valor positivo nunca é renda: pagamento da fatura é `Transferência` e o resto é estorno.
- Parcela antiga da fatura cai no fechamento da fatura; compra do período cai no dia da compra.
- Compra não autorizada é ignorada.
- Id do lançamento importado é derivado do conteúdo: importar o mesmo arquivo duas vezes não duplica nem sobrescreve edição.
- Mesmo valor e tipo com até 2 dias de diferença de um lançamento manual: marcado como possível duplicado e desmarcado. Se o lançamento manual é parcela de dívida ou recorrente confirmado, vale o mês inteiro.
- Parcela de dívida: juros = saldo × taxa; só o restante abate o saldo.
- A divisão usa as receitas reais do mês.
- Recorrente é previsão mensal: só vira lançamento quando a pessoa confirma. Conta como feito se houver lançamento confirmado, de mesmo nome ou de mesmo valor até 3 dias da data, mesmo que o pagamento caia nos primeiros dias do mês seguinte ou nos últimos do anterior. O mesmo lançamento não cumpre dois meses: o salário do dia 30 que cai no dia 1º conta para o mês anterior, e o mês corrente continua pendente.
- A previsão soma os recorrentes de cada mês com a média do que não é recorrente.
- A categoria aprendida numa parcela vale para as outras parcelas da mesma compra.
- Indicadores usam meses fechados. O mês corrente, pela metade, só entra quando é o único.
- Regras e tetos são gravados chave a chave: dois aparelhos abertos não apagam o que o outro salvou.
- Campos que salvam sozinhos (percentuais, tetos, meus nomes) entram numa fila: dois ajustes seguidos gravam os dois. Botão de salvar tocado duas vezes continua gravando uma vez só. O toque dado logo depois de sair de um desses campos espera a gravação e vale; o giro de espera só aparece quando a gravação passa de um quarto de segundo. Se a tela é pintada no meio da gravação (seta do mês ou da semana, menu, tema), o campo volta com o valor gravado quando ela termina. Se a gravação falha, o campo volta com o valor do banco, e o aviso de erro não é coberto pelo "salvo" do campo seguinte. Com a pessoa escrevendo em outro campo a tela não é pintada na hora: isso fica para a gravação seguinte ou para a conferência de 30 segundos. Seta do teclado segurada num percentual grava só o último valor de cada leva, não um por repetição.
- A cada 30 segundos com o app aberto, e sempre que ele volta para a frente, o app confere se chegou lançamento por fora (WhatsApp, outro aparelho) e atualiza a tela. Custa três leituras, no máximo a cada 10 segundos: a configuração, a quantidade de lançamentos e, dos criados depois da última carga, a quantidade com a soma das horas de criação. Só recarrega tudo se uma delas mudou. Assim percebe também a troca feita por fora (apagar e lançar de novo pelo WhatsApp) quando um lançamento feito no app é mais novo que ela. Não confere com um diálogo aberto, com uma importação em revisão nem enquanto a pessoa digita num campo. Lançamento editado em outro aparelho só aparece ao reabrir o app.
- Antes de marcar os repetidos de um arquivo, o app relê os lançamentos do banco: o que entrou pelo WhatsApp ou por outro aparelho depois da última carga também é reconhecido. Se essa leitura falha, a importação não abre.
- Arquivo em que tudo já estava importado não abre a revisão: o app só avisa.
- Depois de salvar ou apagar pelo diálogo, o foco do teclado volta para o item salvo, ou para o começo da página.
- A conta sugerida num lançamento novo é a do último lançamento feito à mão, pela hora em que foi criado. Não contam os importados, os do WhatsApp, a parcela de dívida nem o lançamento de uma recorrente.
- A busca acha valor escrito dos dois jeitos: `1234,50` e `1.234,50`.
- Um arquivo escolhido enquanto outro ainda está em revisão não substitui a revisão aberta: o app avisa para salvar ou descartar primeiro.

## Alternativas descartadas
- Levar para uma página do Claude: perde login próprio e exige refazer quase todas as telas.
- Refazer do zero com framework: mais demora, sem ganho para uso pessoal.

## Testes
- `npm test`: cálculos, leitura de extratos, leitor de frases e núcleo do agente do WhatsApp.
- `npm run test:regras`: regras do Firestore no emulador (precisa de Java 21).
- Tela: `firebase emulators:start --only auth,firestore --project demo-profitfirst` e um servidor estático na raiz. Em localhost o app só usa o emulador.

## Publicação
`main` alimenta o GitHub Pages. Nada vai para `main`, nem as regras do Firestore, sem autorização.
