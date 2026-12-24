# Modernização do Profit First

## Por quê
Ver para onde vai o dinheiro e quanto separar em cada conta, num lugar só, sem digitar tudo à mão.

## Decisões
- Mantém Firebase Auth, Firestore, o projeto `financeproft` e o formato dos dados (`users/{uid}/...`). Nada antigo precisa migrar.
- Continua site estático, sem build. `index.html` + `css/app.css` + três módulos:
  - `js/core.mjs`: cálculos puros (datas, dívida, distribuição, semana, categorias).
  - `js/importar.mjs`: leitura de OFX, CSV (Nubank, Inter) e PDF do BTG (extrato e fatura).
  - `js/app.mjs`: tela e Firestore.
- O agente é determinístico e roda no navegador: extratos não são enviados a nenhum serviço, só os lançamentos confirmados vão para o Firestore.
- O repositório é público. Lançamentos, tetos, nomes e regras pessoais ficam em `dados/` (fora do git) ou no banco.

## Regras de negócio
- Pagamento de fatura e Pix entre contas próprias são `Transferência`, não gasto. As compras entram pela fatura do cartão.
- Estorno é `Despesa` negativa: abate a categoria, não vira receita.
- Parcela antiga da fatura cai no fechamento da fatura; compra do período cai no dia da compra.
- Compra não autorizada é ignorada.
- Id do lançamento importado é derivado do conteúdo: importar o mesmo arquivo duas vezes não duplica nem sobrescreve edição.
- Mesmo valor e tipo com até 2 dias de diferença de um lançamento manual: marcado como possível duplicado e desmarcado.
- Parcela de dívida: juros = saldo × taxa; só o restante abate o saldo.
- A divisão usa as receitas reais do mês.

## Alternativas descartadas
- Levar para uma página do Claude: perde login próprio e exige refazer quase todas as telas.
- Refazer do zero com framework: mais demora, sem ganho para uso pessoal.

## Testes
- `npm test`: cálculos e leitura de extratos.
- `npm run test:regras`: regras do Firestore no emulador (precisa de Java 21).
- Tela: `firebase emulators:start --only auth,firestore --project demo-profitfirst` e um servidor estático na raiz. Em localhost o app só usa o emulador.

## Publicação
`main` alimenta o GitHub Pages. Nada vai para `main`, nem as regras do Firestore, sem autorização.
