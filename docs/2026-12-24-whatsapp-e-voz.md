# WhatsApp, voz e lançamento rápido

## Por quê
Registrar um gasto tem de levar o tempo de mandar uma mensagem. Quem precisa abrir o app e preencher um formulário deixa para depois, e o controle fica furado. Consultar segue a mesma lógica: "quanto já gastei com mercado" merece resposta na hora, por escrito ou por voz.

## O que existe
- **Lançamento rápido no app.** Uma caixa no Início entende frases ("mercado 45,90 ontem", "recebi 3000 de salário") e perguntas ("quanto gastei com uber"). Mostra o que entendeu, com o efeito no teto da categoria, antes de salvar. O microfone dita a frase; pergunta falada é respondida em voz alta.
- **Agente do WhatsApp** (pasta `agente/`). Um programa que roda no computador, lê uma única conversa e lança ou responde. Aceita texto e áudio.
- **App instalável.** `manifest.webmanifest` e ícones permitem colocar o Profit First na tela inicial do celular.

## Como funciona
```
WhatsApp ─► ponte local (whatsapp-bridge: guarda as mensagens em SQLite)
                │ leitura só da conversa escolhida
                ▼
        agente/whats.mjs ─► js/frase.mjs (entende a frase)
                │                    │
                │ resposta           ▼
                ▼            Firestore, com a conta do robô
        ponte local (127.0.0.1) ─► WhatsApp
```
- `js/frase.mjs`: leitor de frases, puro e determinístico. É o mesmo no site e no agente. Não usa IA: a mesma frase dá sempre o mesmo resultado, não custa nada e não manda texto para fora.
- `agente/nucleo.mjs`: o que fazer com cada mensagem (lançar, responder, apagar o último, resumo da semana). Não toca em rede nem em disco, por isso é testado sem WhatsApp.
- `agente/fb.mjs`: cliente HTTP mínimo do Firebase (login e Firestore), sem dependências.
- `agente/whats.mjs`: pareamento, leitura da ponte, áudio e o laço principal.
- Áudio: a ponte baixa o arquivo e o Whisper transcreve neste computador (modelo `small`, uns 15 segundos por áudio em CPU). O áudio não sai da máquina.

## Decisões
- **O robô tem conta própria e permissão mínima.** Ele nunca recebe a senha do dono. É uma conta à parte, que só vale enquanto existir `robos/{uid do robô}` apontando para o dono e enquanto a configuração do dono (`users/{uid}.robo`) apontar de volta para o robô. As regras do Firestore deixam o robô ler os dados do dono, criar lançamentos marcados com `via: 'whatsapp'` (campos, tipos e tamanhos conferidos, e só com id no formato `wa_` mais 24 letras e números) e apagar apenas esses. Ele não altera nada e não mexe em metas, dívidas, tetos ou configuração.
- **Um robô por conta, e a tela mostra quem tem acesso.** Autorizar e desligar gravam a autorização e a configuração numa operação só (tudo ou nada). Não existe robô com acesso que a tela Agente não mostre, e autorizar um robô novo tira o anterior.
- **A autorização é dada no app, com um código que só a janela do computador mostra.** O programa sorteia o código (cinco caracteres e um de conferência), mostra na janela e guarda junto da credencial. O app pede o código, grava o que foi digitado em `robos/{uid do robô}.codigo`, e o programa só aceita a autorização que traz o código da janela dele. O código não está no endereço do pedido: quem só viu o link não consegue ligar o robô de outra pessoa na própria conta para receber os lançamentos dela. O caractere de conferência serve para o app acusar erro de digitação na hora; quem decide é o programa. "Desligar robô", na tela Agente, corta o acesso na hora.
- **Cada pedido de autorização usa um robô novo.** Pedido que não foi autorizado não é reaproveitado, e autorização que chega sem o código da janela é recusada: o programa para e o próximo pedido começa do zero. Robô desligado no app também não volta: ao ligar de novo o programa cria outra conta, e a credencial antiga não serve para mais nada.
- **Autorizado vale até desligar.** Se a escolha da conversa não termina (ponte desligada, frase que não chegou, grupo recusado), o robô continua autorizado e aparece na tela Agente. Rodar de novo continua da escolha da conversa; "Desligar robô" encerra. O programa diz isso na hora em que a autorização chega.
- **O programa confere o acesso de verdade.** Antes de ligar, e quando o banco recusa uma gravação, ele tenta ler os dados do dono com a conta do robô. É essa leitura que diz se o robô ainda está autorizado, não o que ficou anotado no computador.
- **Uma conversa só, a partir do pareamento.** A pessoa manda um código na conversa que quer usar. A busca por esse código é feita dentro do banco da ponte, então o texto das outras mensagens nem chega ao programa. Grupo é recusado (todos veriam as respostas) e conversa com outra pessoa também.
- **Reprocessar não duplica.** O id do lançamento é derivado do id da mensagem. Se o programa cair depois de gravar e antes de anotar, a mensagem é refeita e o banco recusa a segunda gravação.
- **A resposta espera a ponte.** A confirmação fica guardada até a ponte aceitar o envio, e enquanto isso o agente não lê mensagens novas (elas esperam no banco da ponte). Sem isso um lançamento ficava gravado sem confirmação, a pessoa mandava de novo e o gasto entrava duas vezes; com "apagar" era pior, porque a repetição apagava outro lançamento. Se a resposta sai mais de 10 minutos depois, vai com o aviso "Mensagem atrasada". Depois de um dia é descartada (o resumo da semana espera até cinco dias).
- **Toda resposta começa com 🤖.** Na conversa da pessoa com ela mesma, é essa marca que impede o agente de ler o que ele próprio escreveu. Nessa conversa ele fica calado quando não entende, para não atrapalhar anotações.
- **Freio contra conversa de máquina com máquina.** Depois de três mensagens seguidas sem entender, o agente cala até entender uma. Ao chegar a 30 respostas a mensagens mandadas dentro da mesma hora ele avisa e deixa de ler o que foi mandado até essa hora virar; isso não é lançado. Sem o freio, uma resposta automática do outro lado faria os dois ficarem se respondendo. A conta é pelo horário em que cada mensagem foi mandada, não pelo da leitura: o que você mandou em vários dias com o computador desligado entra inteiro quando ele liga.
- **A fila é tratada na ordem em que as mensagens foram mandadas.** Quando o WhatsApp é pareado de novo na ponte, ela regrava o histórico da mensagem mais nova para a mais velha. O agente lê tudo o que está pendente na conversa, ordena pelo horário e só então trata. Sem isso um "apagar" seria obedecido antes do lançamento a que se refere, e o que foi mandado dias antes da mensagem mais nova seria descartado como antigo. A posição na fila só anda quando a leva termina; o que já foi tratado é reconhecido pela lista de mensagens vistas.
- **Mensagem antiga não volta.** O agente guarda o horário da última mensagem lida e ignora o que for mais de um dia anterior a ela, ou que venha sem horário legível. A ponte regrava o histórico quando reconecta, e sem isso um "apagar" de semanas atrás seria obedecido de novo.
- **O código do pareamento nunca vira lançamento.** "finanças 123456" seria lido como gasto de R$ 123.456,00. A mensagem do código entra como já vista, e o agente pula qualquer mensagem nesse formato (vale também quando outro pareamento é feito na mesma conversa com o agente rodando).
- **Um pareamento por vez.** O agente para sozinho, em até 5 segundos, quando o arquivo de estado muda por fora dele: outro pareamento, ou `desligar`, em outra janela. Assim ele não continua lendo a conversa antiga nem regrava a credencial que acabou de ser apagada.
- **Duas pontes no mesmo computador.** A ponte do número que manda o código vê a mensagem como "minha, para outra pessoa". O pareamento espera alguns segundos pela ponte do número que recebe antes de recusar.
- **Banco da ponte recriado.** Se a última mensagem lida some do banco da ponte, ou reaparece numa posição anterior (WhatsApp pareado de novo na ponte), o agente volta a ler a conversa do começo. O que já foi tratado não se repete: valem a data do pareamento, a lista de mensagens vistas e o id derivado da mensagem.
- **As respostas só saem para `127.0.0.1`.** Elas têm dados financeiros; o programa se recusa a falar com uma ponte que não esteja neste computador.
- **O registro não guarda o texto das mensagens.** `whats.log` anota só o que aconteceu ("mensagem respondida", erros), sem caminho de arquivo de áudio.
- **O app não aparece dentro de quadro de outro site.** `js/tema.js` esconde a página quando ela é aberta dentro de outra, para ninguém induzir um toque no pedido de autorização.
- **Credencial fora do repositório.** A conta do robô e o estado ficam em `~/.profitfirst/whats.json`.
- **Ditado do navegador para a voz no app.** Não exige instalar nada. No Chrome o áudio é processado pelo serviço de voz do Google; quem não quiser isso usa só o teclado ou o WhatsApp, onde a transcrição é local.

## Regras de negócio
- Lançamento por voz ou por frase no app nunca salva sozinho: mostra o que entendeu e espera o toque em enviar. No WhatsApp salva direto e responde com a confirmação; "apagar" desfaz.
- "apagar" desfaz o último lançamento feito pelo robô (guarda os dez mais recentes). Nunca apaga o que foi lançado no app ou importado.
- A categoria vem das regras aprendidas, depois do nome do lugar, depois de palavras do dia a dia. Terminar a frase com o nome de uma categoria escolhe essa categoria, e ela vence a regra aprendida.
- Data sem ano ou sem mês é a ocorrência mais recente que existe e não está no futuro: "dia 31" dito em 24 de dezembro é 31 de outubro. Com ano, vale "05/03/25" ou "05/03/2025": ano fora de 2000 a 2099 não é lido como data e fica na descrição.
- Áudio com pausa chega transcrito em várias linhas e é lido como uma frase só. Mensagem escrita com mais de uma linha continua não sendo lançamento.
- Conta padrão: Nubank, se a frase não disser outra.
- Pagar a fatura do cartão é `Transferência`, com ou sem o nome do banco ("paguei a fatura do nubank 2300"): as compras entram pela fatura. "Fatura da luz" continua gasto.
- Verbo de gasto vence palavra de receita: "paguei o salário da babá 1500" é despesa.
- Ano não é valor: "resumo de 2025" é consulta e "iptu 2026 350" custa 350. Vale para os dez anos anteriores e o seguinte. Um número sozinho num lançamento ("aluguel 2026") é sempre o valor.
- "Parcela 3/10" é a terceira de dez, não uma data. Com ano ("parcela 15/12/2026") ou com o primeiro número maior que o segundo ("parcela 22/12") é data. "Mil e 500" vale 1.500 e "50 centavos" vale 0,50.
- Consultas usam o que está no banco. O agente relê os dados no máximo a cada dois minutos.
- Resumo da semana, para quem pediu no pareamento: uma vez por semana, na segunda-feira depois das 8h ou quando o agente for ligado. Ele espera a fila de mensagens esvaziar e dois minutos de agente ligado, para contar o que ainda está chegando.
- Na confirmação, "hoje" e "ontem" contam do dia em que a resposta sai. Mensagem mandada dias antes e lida agora é confirmada com a data ("21/12").
- Número que é nome ou medida não é o valor: "99 23,50" é uma corrida de R$ 23,50 pelo app 99, "tv 4k 2500" custa 2.500, "internet 500 mega 99,90" custa 99,90 e "jantar 50 com 2 amigos" custa 50. Sozinho, o número volta a ser o valor: "mercado 99", "recebi 5k de salário".
- Com o app aberto, ele confere a cada 30 segundos, e sempre que volta para a frente, se chegou lançamento por fora, e atualiza a tela sozinho (no máximo a cada 10 segundos). Percebe lançamento novo, apagado, e também "apagar" seguido de outro lançamento. Não confere enquanto você digita num campo.
- No ditado do app, tocar em enviar encerra a escuta: o resto da fala não volta para o campo.

## O que mandar
Para lançar: `mercado 45,90`, `gastei 23 de uber ontem`, `recebi 3000 de salário`, `almoço 35 dia 20 no cartão nubank`, `presente 120 família`.
Para consultar: `resumo`, `quanto gastei com mercado`, `quanto gastei em novembro`, `tetos`, `falta lançar`, `últimos 5`, `semana`.
Outros: `ajuda`, `apagar`.

## Como ligar
1. Publicar as regras do Firestore e só depois o site, nessa ordem. O site novo lê a coleção `recorrentes`, que as regras antigas não liberam: com o site novo e as regras velhas o app não carrega. O robô também depende das regras novas.
2. Ligar a ponte do WhatsApp do número que vai receber as mensagens.
3. Dar dois cliques em `agente/Ligar WhatsApp.cmd`. Na primeira vez o programa cria o robô e abre o app para a autorização: você digita no app o código que aparece na janela. Depois ele mostra uma frase com outro código, para você mandar na conversa que quer usar.
4. Para parar de vez: no app, Agente, "Desligar robô"; no computador, `node agente/whats.mjs desligar`. Se o agente estiver rodando, o comando espera ele parar (alguns segundos) e apaga a credencial de novo, para uma gravação do agente no mesmo instante não trazer o arquivo de volta.
5. Para voltar a usar depois de "Desligar robô": abrir `Ligar WhatsApp.cmd` de novo. Ele cria um robô novo e pede a autorização e a frase na conversa outra vez.

Enquanto as regras novas do Firestore não forem publicadas, o programa avisa que o banco recusou o acesso e não grava nada no banco. A primeira tentativa deixa uma conta de robô sem acesso no Firebase Auth; as seguintes usam essa mesma conta para dar o aviso.

Precisa de Node 24 ou mais novo (usa `node:sqlite`). Para áudio, também do Whisper e do ffmpeg instalados.

## Limites conhecidos
- O agente só responde com o computador e a ponte ligados.
- Ele entende o repertório acima. Pergunta livre fora dele recebe "Não entendi".
- Não edita lançamentos, não responde em áudio e não lê imagem de comprovante.
- Mensagem mandada mais de dois minutos depois da anterior faz o agente reler todos os lançamentos, e o app aberto na tela relê também quando algo muda. O plano grátis do Firestore dá 50 mil leituras por dia: com 1.500 lançamentos, isso são umas 30 mensagens espaçadas por dia, ou metade com o app aberto. Chegando perto disso, trocar a leitura completa por consulta do mês.
- A ponte do WhatsApp é um programa à parte, que não faz parte deste repositório. Convém que ela atenda só em `127.0.0.1`.
- Com o freio puxado (30 respostas a mensagens da mesma hora), o que for mandado até a hora virar não é lançado nem volta depois.
- Se a ponte entregar o histórico em partes, com a mais nova primeiro, o que vier numa parte seguinte com mais de um dia de diferença para a última mensagem lida é ignorado. Confira no app depois de parear o WhatsApp de novo.
- Confirmação que não conseguiu sair em um dia é descartada. O lançamento continua gravado e aparece no app.
- O leitor de frases escolhe um valor só. Ficam errados, e a confirmação mostra: "100 folhas sulfite 12" (lê 100), "gastei 50 com 20 amigos" (lê 50,20, como em "50 com 20" falado) e "camisetas 2 de 99" (lê 2). Escrever o valor com vírgula resolve: "12,00", "50,00", "99,00".
- O pareamento da conversa aceita a frase mandada até 10 minutos antes do pedido. Com o relógio do computador mais de 10 minutos adiantado, a frase não é achada: acerte o relógio e rode de novo.

## Riscos que ficam
- **Autorizar o robô de outra pessoa.** Quem receber um link do app com `#robo=` e um código, e digitar esse código, dá a um robô alheio leitura das finanças e permissão de criar lançamentos. O código secreto não cobre isso: quem manda o link é o dono daquele robô e conhece o código. A tela avisa para cancelar se o link veio de alguém. Regra prática: só autorize logo depois de você mesmo abrir "Ligar WhatsApp" no seu computador. Se um dia isso preocupar, a saída é inverter o fluxo: o app gera o código e a pessoa digita na janela do computador.
- **Credencial do robô em texto puro.** Fica em `~/.profitfirst/whats.json`. Quem lê os arquivos do usuário neste computador usa o robô (lê tudo, cria lançamentos, apaga os do WhatsApp). "Desligar robô" no app invalida.
- **Quem escreve na conversa fala com o robô.** Qualquer programa deste computador que consiga mandar mensagem pela ponte na conversa escolhida é tratado como o dono.
- **Anotação com número vira lançamento.** Na conversa consigo mesmo, "comprar 2 pães" é lido como gasto de R$ 2,00. A confirmação aparece na hora e "apagar" desfaz.
- **Contas de robô abandonadas.** Cada pedido de autorização cria uma conta no Firebase Auth, e as que ficam para trás (pedido que não foi autorizado, robô desligado) continuam existindo sem acesso a nada. Dá para apagar pelo console do Firebase.
- **Autorização recusada pelo programa continua aparecendo no app.** Se o código gravado não é o da janela, o programa não usa o robô, mas a tela Agente mostra "Robô autorizado" até você desligar ou autorizar o próximo. Esse robô não tem quem o use: a credencial dele foi descartada.

## Alternativas descartadas
- **API oficial do WhatsApp (Cloud API).** Exige número comercial, endereço público para receber mensagens e servidor ligado o tempo todo.
- **Robô na nuvem.** Ficaria sempre ligado, mas guardaria fora de casa uma credencial com acesso às finanças.
- **IA para interpretar as mensagens.** Entenderia pergunta livre, mas custa por mensagem, manda o texto para um serviço externo e pode errar valor. Fica como evolução, só para o que o leitor de frases não entender.

## Testes
- `npm test`: leitor de frases (`tests/frase.test.mjs`) e núcleo do agente (`tests/agente.test.mjs`), incluindo o freio de respostas, a fila de vários dias, a mensagem antiga que reaparece, a resposta guardada quando a ponte recusa e o áudio em várias linhas.
- `npm run test:regras`: o que o robô pode e não pode no Firestore, incluindo a perda de acesso quando a configuração do dono aponta para outro robô e o formato do código na autorização.
- `tests/e2e/whats.mjs`: ponta a ponta contra o emulador, com uma ponte de mentira (mesmo esquema de tabelas e mesmas rotas da verdadeira). Cobre pareamento na conversa própria, com outro número e com duas pontes no computador, recusa de grupo e de conversa alheia, texto, consulta, áudio pelo Whisper, apagar, queda e retomada sem duplicar, ponte que recusa um envio, código de pareamento que não vira lançamento, banco da ponte recriado, `desligar` com o agente rodando, a parada quando o dono desliga o robô, o novo pedido de autorização depois disso (robô novo, credencial antiga sem acesso, a conversa antiga fora do estado e o agente novo esperando o antigo sair), o histórico gravado da mensagem mais nova para a mais velha e a autorização que chega sem o código da janela (modo `intruso`). O modo de usar está no começo do arquivo.
- Ainda não foi testado com o WhatsApp de verdade nem com microfone de verdade.
