/* Controle de Ferramentas: abre e funciona sem internet.

   Como funciona, por analogia: este arquivo é um ajudante que fica no aparelho
   com uma cópia do app na gaveta.
   - Com internet: busca sempre a versão mais nova e troca a cópia da gaveta.
   - Sem internet, ou se ela demorar demais: entrega a cópia da gaveta.

   Ele guarda só o app (página, ícone e letras). Os seus dados salvos ficam em
   outro lugar (localStorage), e este arquivo não lê nem apaga nada de lá.

   Todos os apps deste endereço dividem o mesmo armário de cópias. Por isso cada
   um usa um nome próprio e só limpa as gavetas que começam com esse nome. */

const PREFIXO = 'ferramentas-app-';
const GAVETA = PREFIXO + 'v1';
const PAGINA = './';
const ARQUIVOS = [PAGINA, './icone-ferramentas.png'];
const SERVIDORES_DE_LETRAS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const ESPERA_MAXIMA = 3000; // ms: internet mais lenta que isso, abre a cópia guardada

const absoluto = (caminho) => new URL(caminho, self.registration.scope).href;
const procurar = (gaveta, endereco) => gaveta.match(endereco, { ignoreVary: true });
const esperar = (ms) => new Promise((pronto) => setTimeout(pronto, ms));

// Busca na internet e só troca a cópia guardada se o arquivo chegou inteiro e certo.
async function buscarEGuardar(endereco, opcoes) {
  const resposta = await fetch(endereco, opcoes);
  if (!resposta.ok || resposta.redirected) throw new Error('resposta inesperada: ' + resposta.status);
  await resposta.clone().arrayBuffer(); // falha aqui se a conexão cair no meio
  try {
    const gaveta = await caches.open(GAVETA);
    await gaveta.put(endereco, resposta.clone());
  } catch (erro) { /* sem espaço para guardar: o app abre do mesmo jeito */ }
  return resposta;
}
const buscarArquivo = (caminho) => buscarEGuardar(absoluto(caminho), { cache: 'no-cache' });
const buscarLetra = (endereco) => buscarEGuardar(endereco, { mode: 'cors', credentials: 'omit' });

self.addEventListener('install', (evento) => {
  self.skipWaiting();
  evento.waitUntil(Promise.all(ARQUIVOS.map(buscarArquivo)));
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes
      .filter((nome) => nome.startsWith(PREFIXO) && nome !== GAVETA)
      .map((nome) => caches.delete(nome)));
    await self.clients.claim();
  })());
});

// Internet primeiro (versão mais nova); cópia guardada se falhar ou demorar.
async function entregarArquivo(caminho, daInternet) {
  const gaveta = await caches.open(GAVETA);
  const guardado = await procurar(gaveta, absoluto(caminho));
  if (!guardado) return daInternet;
  return Promise.race([
    daInternet.catch(() => guardado),
    esperar(ESPERA_MAXIMA).then(() => guardado),
  ]);
}

// As letras (fontes) não mudam: cópia guardada primeiro, internet só se faltar.
async function entregarLetra(evento) {
  const endereco = evento.request.url;
  const guardada = await procurar(await caches.open(GAVETA), endereco);
  if (guardada) return guardada;
  const daInternet = buscarLetra(endereco);
  evento.waitUntil(daInternet.catch(() => {}));
  return Promise.race([
    daInternet.catch(() => Response.error()),
    esperar(ESPERA_MAXIMA).then(() => Response.error()), // usa a letra do próprio aparelho
  ]);
}

self.addEventListener('fetch', (evento) => {
  if (evento.request.method !== 'GET') return;
  const endereco = new URL(evento.request.url);

  if (SERVIDORES_DE_LETRAS.includes(endereco.hostname)) {
    evento.respondWith(entregarLetra(evento));
    return;
  }

  const semExtras = endereco.origin + endereco.pathname;
  const caminho = semExtras === absoluto('./index.html')
    ? PAGINA
    : ARQUIVOS.find((arquivo) => absoluto(arquivo) === semExtras);
  if (!caminho) return; // não é arquivo do app: segue o caminho normal

  const daInternet = buscarArquivo(caminho);
  evento.waitUntil(daInternet.catch(() => {})); // termina de atualizar a cópia mesmo se demorar
  evento.respondWith(entregarArquivo(caminho, daInternet));
});

// O app pergunta, ao abrir, se está tudo guardado. O que faltar é buscado agora.
async function preparar(letras) {
  const gaveta = await caches.open(GAVETA);
  const faltando = async (endereco) => !(await procurar(gaveta, endereco));

  await Promise.all(ARQUIVOS.map(async (caminho) => {
    if (await faltando(absoluto(caminho))) await buscarArquivo(caminho).catch(() => {});
  }));
  await Promise.all(letras.map(async (endereco) => {
    if (!SERVIDORES_DE_LETRAS.includes(new URL(endereco).hostname)) return;
    if (await faltando(endereco)) await buscarLetra(endereco).catch(() => {});
  }));

  const guardados = await Promise.all(ARQUIVOS.map((caminho) => procurar(gaveta, absoluto(caminho))));
  return guardados.every(Boolean);
}

self.addEventListener('message', (evento) => {
  if (!evento.data || evento.data.tipo !== 'preparar') return;
  evento.waitUntil(preparar(evento.data.letras || [])
    .catch(() => false)
    .then((pronto) => evento.ports[0] && evento.ports[0].postMessage({ pronto })));
});
