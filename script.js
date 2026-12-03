import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
    getFirestore,
    collection,
    addDoc,
    serverTimestamp,
    query,
    orderBy,
    getDocs,
    limit,
    doc,
    setDoc,
    deleteDoc,
    increment,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCKht1DJm9wgzUmSOqR4E1vegsMKmBipR0",
  authDomain: "lumake-e70d7.firebaseapp.com",
  projectId: "lumake-e70d7",
  storageBucket: "lumake-e70d7.firebasestorage.app",
  messagingSenderId: "698082106260",
  appId: "1:698082106260:web:50e2fc2b92901790164d81"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

let musicas = [];
let cacheAtivo = true;
let letraAtualSelecionada = null;

/* ---------- ESTADO DE BUSCA / PERFORMANCE ---------- */
let telaAtual = "search";
let termoBuscaAtual = "";
let indiceBusca = [];            // índice pré-normalizado (busca rápido, sem recalcular acentos)
let indicePorLetra = new Map();  // artistas já agrupados/ordenados por letra inicial
let resultadosBuscaCache = [];
let resultadosRenderizados = 0;
let contagemPorLetra = new Map();  // letra -> quantidade (evita varrer o catálogo)
let indiceReferencia = null;       // referência do array usado para montar o índice
let navegarTela = null;            // troca de aba a partir da barra de busca
let timerBusca = null;
let timerSalvarCache = null;
const RESULTADOS_LOTE = 60;      // renderização em lotes (evita travar a interface)

const DADOS_EMBUTIDOS = [
    { id: 1, artista: "ANA CASTELA", nome: "NOSSO QUADRO", codigo: "21223", favorita: false },
    { id: 2, artista: "JORGE E MATEUS", nome: "200 POR HORA", codigo: "1761", favorita: false },
    { id: 3, artista: "CLÉBER E CAUAN", nome: "200 REAIS", codigo: "11669", favorita: false },
    { id: 4, artista: "TAYLOR SWIFT", nome: "22 TWENTY TWO", codigo: "20244", favorita: false },
    { id: 5, artista: "MATO GROSSO E MATHIAS", nome: "24 HORAS DE AMOR", codigo: "15601", favorita: false },
    { id: 6, artista: "AMADO BATISTA", nome: "24 HORAS NO AR", codigo: "4060", favorita: false },
    { id: 7, artista: "LUDMILLA", nome: "24 HORAS POR DIA", codigo: "10318", favorita: false },
    { id: 8, artista: "JASON MRAZ", nome: "93 MILLION MILES", codigo: "19081", favorita: false },
    { id: 9, artista: "THALLES ROBERTO", nome: "A ALEGRIA ESTÁ NO CORAÇÃO", codigo: "20397", favorita: false },
    { id: 10, artista: "FUNDO DE QUINTAL", nome: "A AMIZADE", codigo: "3861", favorita: false },
    { id: 11, artista: "6L6", nome: "DECLARAÇÃO", codigo: "10004", favorita: false },
    { id: 12, artista: "A BANDA MAIS BONITA DA CIDADE", nome: "ORAÇÃO", codigo: "2748", favorita: false },
    { id: 13, artista: "A BANDA MAIS BONITA DA CIDADE", nome: "CANÇÃO PRA NÃO VOLTAR", codigo: "15450", favorita: false },
    { id: 14, artista: "A COR DO SOM", nome: "ABRI A PORTA", codigo: "6402", favorita: false },
    { id: 15, artista: "A COR DO SOM", nome: "MENINO DEUS", codigo: "7175", favorita: false }
];

function salvarCacheMusicas() {
    if (musicas.length > 0) {
        const cache = {
            data: musicas,
            timestamp: new Date().getTime(),
            total: musicas.length
        };
        localStorage.setItem("lumake_cache", JSON.stringify(cache));
        console.log(`✅ Cache salvo com ${musicas.length} músicas`);
    }
}

function agendarSalvarCacheMusicas() {
    if (timerSalvarCache) clearTimeout(timerSalvarCache);
    timerSalvarCache = setTimeout(() => {
        timerSalvarCache = null;
        salvarCacheMusicas();
    }, 900);
}

function salvarCacheAgora() {
    if (timerSalvarCache) {
        clearTimeout(timerSalvarCache);
        timerSalvarCache = null;
    }
    salvarCacheMusicas();
}

function carregarCacheMusicas() {
    const cacheSalvo = localStorage.getItem("lumake_cache");
    if (cacheSalvo) {
        const cache = JSON.parse(cacheSalvo);
        if (cache.data && Array.isArray(cache.data) && cache.data.length > 0) {
            const validMusicas = cache.data.filter(m => 
                m.nome && m.artista && 
                m.nome.length > 1 && 
                m.artista.length > 1
            );
            if (validMusicas.length > 0) {
                musicas = validMusicas;
                console.log(`📀 Cache carregado: ${musicas.length} músicas`);
                return true;
            }
        }
    }
    return false;
}

function carregarDadosEmbutidos() {
    musicas = JSON.parse(JSON.stringify(DADOS_EMBUTIDOS));
    console.log(`📦 Dados embutidos carregados: ${musicas.length} músicas`);
    agendarSalvarCacheMusicas();
}

function temInternet() {
    return navigator.onLine;
}

async function carregarMusicasDaPlanilha() {
    if (carregarCacheMusicas()) {
        console.log("📀 Usando dados do cache");
    } else {
        console.log("📦 Nenhum cache encontrado - usando dados embutidos");
        carregarDadosEmbutidos();
    }

    if (temInternet()) {
        // Atualização em segundo plano: não bloqueia a interface
        atualizarDadosOnline();
    }
}

async function atualizarDadosOnline() {
    try {
        const url = "https://docs.google.com/spreadsheets/d/e/2PACX-1vTlpvfS6wXp-xJ66K2kp4AJXJ0oK0aZWWKmGt72iLCQav5Dxx56_BzoqznCPi11YA/pub?output=csv";
        console.log("🌐 Atualizando dados da planilha...");
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const csvText = await response.text();
        const linhas = csvText.split(/\r?\n/).filter(l => l.trim());
        if (linhas.length === 0) throw new Error("Planilha vazia");
        
        const novasMusicas = [];
        let idCounter = 1;
        
        for (let i = 0; i < linhas.length; i++) {
            const colunas = linhas[i].split(",");
            if (colunas.length < 10) continue;
            
            const artistaRaw = [colunas[1], colunas[2], colunas[3]].filter(v => v && v.trim()).join(" ").trim();
            const codigoRaw = [colunas[4], colunas[5], colunas[6], colunas[7]].filter(v => v && v.trim()).join(" ").trim();
            const nomeRaw = [colunas[9], colunas[10], colunas[11], colunas[12]].filter(v => v && v.trim()).join(" ").trim();
            
            const artista = artistaRaw.replace(/^["']|["']$/g, '');
            const codigo = codigoRaw.replace(/^["']|["']$/g, '');
            const nome = nomeRaw.replace(/^["']|["']$/g, '');
            
            const isValid = nome && nome.length > 1 && artista && artista.length > 1;
            const isHeader = nome.toLowerCase().includes("música") && artista.toLowerCase().includes("artista");
            
            if (isValid && !isHeader) {
                novasMusicas.push({
                    id: idCounter++,
                    artista: artista,
                    nome: nome,
                    codigo: codigo || "---",
                    favorita: false
                });
            }
        }
        
        if (novasMusicas.length > 0) {
            const favoritosAntigos = new Map();
            musicas.forEach(m => {
                if (m.favorita) favoritosAntigos.set(m.codigo, true);
            });
            novasMusicas.forEach(m => {
                if (favoritosAntigos.has(m.codigo)) {
                    m.favorita = true;
                }
            });
            musicas = novasMusicas;
            console.log(`✅ Planilha atualizada: ${musicas.length} músicas`);
            agendarSalvarCacheMusicas();
            reidratarAposDados();
        } else {
            console.log("⚠️ Nenhuma música encontrada na planilha");
        }
    } catch (erro) {
        console.error("❌ Erro ao atualizar dados online:", erro);
    }
}

function atualizarEstatisticas() {
    const artistasUnicos = [...new Set(musicas.map(m => m.artista))];
    const elMusicas = document.getElementById("sobre-musicas");
    const elArtistas = document.getElementById("sobre-artistas");
    if (elMusicas) elMusicas.textContent = musicas.length;
    if (elArtistas) elArtistas.textContent = artistasUnicos.length;
}

function reidratarAposDados() {
    construirIndices();
    atualizarEstatisticas();
    renderizarSidebarLetras();
    renderizarFavoritas();
    atualizarTelaCatalogo();
}

function salvarFavoritos() {
    const favoritas = musicas.filter(m => m.favorita).map(m => ({ id: m.id, codigo: m.codigo }));
    localStorage.setItem("lumake_favoritas", JSON.stringify(favoritas));
    agendarSalvarCacheMusicas();
}

function carregarFavoritos() {
    const salvas = localStorage.getItem("lumake_favoritas");
    if (salvas) {
        const idsFavoritos = JSON.parse(salvas);
        musicas.forEach(m => {
            m.favorita = idsFavoritos.some(f => f.id === m.id || f.codigo === m.codigo);
        });
    }
}

function toggleFavorito(id) {
    const musica = musicas.find(m => String(m.id) === String(id));
    if (!musica) return;

    musica.favorita = !musica.favorita;
    salvarFavoritos();
    atualizarBotoesFavorito(musica);

    if (telaAtual === "favoritas") renderizarFavoritas();
}

function atualizarBotoesFavorito(musica) {
    const icone = musica.favorita ? "❤️" : "🤍";
    const botoes = document.querySelectorAll(`.favoritar-btn[data-id="${String(musica.id)}"]`);
    botoes.forEach((btn) => {
        btn.textContent = icone;
        btn.setAttribute("aria-pressed", musica.favorita ? "true" : "false");
    });
}

function ordenarPorArtista(lista) {
    return [...lista].sort((a, b) => a.artista.localeCompare(b.artista, 'pt'));
}

function agruparPorLetraArtista(lista) {
    const grupos = {};
    lista.forEach(musica => {
        const letra = (musica.artista || "").charAt(0).toUpperCase();
        if (!grupos[letra]) grupos[letra] = [];
        grupos[letra].push(musica);
    });
    return grupos;
}

/* Cria uma única vez o índice normalizado (busca instantânea) e o agrupamento por letra */
function construirIndices() {
    const ordenadas = ordenarPorArtista(musicas);
    indiceReferencia = musicas;

    indiceBusca = ordenadas.map((musica, ordem) => {
        const artista = normalizarTermo(musica.artista);
        const nome = normalizarTermo(musica.nome);
        const codigo = normalizarTermo(musica.codigo);
        return {
            musica,
            ordem,
            artista,
            nome,
            codigo,
            completo: `${artista} ${nome} ${codigo}`
        };
    });

    indicePorLetra = new Map();
    contagemPorLetra = new Map();

    indiceBusca.forEach(item => {
        const letra = (item.musica.artista || "").charAt(0).toUpperCase();
        if (!indicePorLetra.has(letra)) {
            indicePorLetra.set(letra, []);
            contagemPorLetra.set(letra, 0);
        }
        indicePorLetra.get(letra).push(item.musica);
        contagemPorLetra.set(letra, contagemPorLetra.get(letra) + 1);
    });
}

function indicesProntos() {
    return musicas.length > 0 && indiceReferencia === musicas;
}

function getArtistasPorLetra(letra) {
    if (!indicesProntos()) construirIndices();
    return indicePorLetra.get(String(letra || "").toUpperCase()) || [];
}

function atualizarTelaCatalogo() {
    if (termoBuscaAtual) {
        renderizarResultadosBusca(termoBuscaAtual);
        return;
    }
    if (letraAtualSelecionada) {
        renderizarPorLetra(letraAtualSelecionada);
        return;
    }
    renderizarCatalogoVazio();
}

function renderizarCatalogoVazio() {
    const container = document.getElementById("catalogo-container");
    if (!container) return;
    container.innerHTML = `
        <div style="position:relative; text-align:center; padding:44px 22px; border-radius:22px; background:linear-gradient(165deg, rgba(255,255,255,0.075), rgba(255,255,255,0.022)); border:1px solid rgba(255,255,255,0.075); box-shadow:0 18px 44px -30px rgba(0,0,0,0.95); overflow:hidden;">
            <div style="position:absolute; top:0; left:0; right:0; height:2px; background:linear-gradient(90deg,#22d3ee,#a855f7,#ec4899); opacity:0.85;"></div>
            <div style="width:66px; height:66px; margin:0 auto 16px auto; display:grid; place-items:center; border-radius:20px; font-size:28px; background:linear-gradient(135deg,#8b5cf6,#ec4899); box-shadow:0 20px 40px -20px rgba(236,72,153,0.95);">🎤</div>
            <div style="font-size:13px; font-weight:800; letter-spacing:1.4px; text-transform:uppercase; color:#ffffff; margin-bottom:8px;">Catálogo de músicas</div>
            <div style="font-size:14px; color:#b7aed3;">${musicas.length} músicas cadastradas</div>
            <div style="margin-top:14px; font-size:12px; color:#8d85a8;">Clique em uma letra ao lado para filtrar por artista</div>
        </div>
    `;
}

function renderizarPaginaLetra(letra, musicasDaLetra) {
    const container = document.getElementById("catalogo-container");
    if (!container) return;
    
    container.innerHTML = `
        <div class="category-letter">${letra} <span class="count">(${musicasDaLetra.length} músicas)</span></div>
    `;
    
    const fragmento = document.createDocumentFragment();
    musicasDaLetra.forEach(musica => fragmento.appendChild(criarItemMusica(musica)));
    container.appendChild(fragmento);
    
    const content = document.getElementById("content-area");
    if (content) content.scrollTop = 0;
}

function criarItemMusica(musica, compacta = false) {
    const item = document.createElement("div");
    item.className = compacta ? "musica-item compacta" : "musica-item";

    const idSeguro = escaparHTML(String(musica.id));
    const artista = escaparHTML(musica.artista);
    const nome = escaparHTML(musica.nome);
    const codigo = escaparHTML(musica.codigo);
    const icone = musica.favorita ? "❤️" : "🤍";
    const pressionado = musica.favorita ? "true" : "false";

    if (compacta) {
        item.innerHTML = `
            <div class="musica-info">
                <div class="musica-artista">${artista}</div>
                <div class="musica-linha">
                    <div class="musica-nome">${nome}</div>
                    <div class="musica-codigo">${codigo}</div>
                </div>
            </div>
            <button class="favoritar-btn" data-id="${idSeguro}" aria-pressed="${pressionado}" aria-label="Favoritar ${artista} - ${nome}">${icone}</button>
        `;
    } else {
        item.innerHTML = `
            <div class="musica-info">
                <div class="musica-artista">${artista}</div>
                <div class="musica-nome">${nome}</div>
                <div class="musica-codigo">Código: ${codigo}</div>
            </div>
            <button class="favoritar-btn" data-id="${idSeguro}" aria-pressed="${pressionado}">${icone}</button>
        `;
    }

    const btn = item.querySelector(".favoritar-btn");
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleFavorito(musica.id);
    });
    return item;
}

function renderizarPorLetra(letra) {
    letraAtualSelecionada = letra;
    const musicasFiltradas = getArtistasPorLetra(letra);
    
    if (musicasFiltradas.length === 0) {
        const container = document.getElementById("catalogo-container");
        if (container) {
            container.innerHTML = `<div class="sem-resultados">Nenhum artista encontrado com a letra "${letra}"</div>`;
        }
        return;
    }
    
    renderizarPaginaLetra(letra, musicasFiltradas);
    atualizarSidebarLetraAtiva(letra);
    
    const content = document.getElementById("content-area");
    if (content) content.scrollTop = 0;
}

function renderizarSidebarLetras() {
    const letras = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
    const container = document.getElementById("sidebar-letters-container");
    if (!container) return;

    if (!indicesProntos()) construirIndices();

    container.innerHTML = "";
    const fragmento = document.createDocumentFragment();

    letras.forEach(letra => {
        const quantidade = contagemPorLetra.get(letra) || 0;
        const existe = quantidade > 0;
        const div = document.createElement("div");
        div.className = `sidebar-letter ${existe ? 'active-letter' : 'inactive-letter'}`;
        div.dataset.letter = letra;
        div.textContent = letra;

        if (existe) {
            div.title = `${letra} - ${quantidade} música(s)`;
            div.addEventListener("click", () => {
                // Ao escolher uma letra, a busca por texto é encerrada
                if (termoBuscaAtual) {
                    termoBuscaAtual = "";
                    const input = document.getElementById("search-input");
                    if (input) input.value = "";
                    const area = document.getElementById("resultados-area");
                    if (area) {
                        area.innerHTML = "";
                        area.style.display = "none";
                    }
                    const catalogo = document.getElementById("catalogo-container");
                    if (catalogo) catalogo.style.display = "";
                }
                renderizarPorLetra(letra);
                const sidebar = document.getElementById("sidebar-letters");
                if (sidebar) {
                    const offset = div.offsetTop - sidebar.clientHeight / 2 + div.clientHeight / 2;
                    sidebar.scrollTop = offset;
                }
            });
        }

        fragmento.appendChild(div);
    });

    container.appendChild(fragmento);

    if (letraAtualSelecionada) {
        atualizarSidebarLetraAtiva(letraAtualSelecionada);
    }
}

function atualizarSidebarLetraAtiva(letra) {
    document.querySelectorAll(".sidebar-letter").forEach(el => {
        el.classList.remove("active-letter");
        el.style.background = "transparent";
        el.style.border = "none";
        el.style.boxShadow = "none";
        if (el.dataset.letter === letra) {
            el.classList.add("active-letter");
            el.style.background = "rgba(168, 85, 247, 0.2)";
            el.style.border = "2px solid #a855f7";
            el.style.boxShadow = "0 0 15px rgba(168, 85, 247, 0.3)";
        }
    });
    
    const sidebar = document.getElementById("sidebar-letters");
    if (sidebar) {
        const activeEl = sidebar.querySelector(".sidebar-letter.active-letter");
        if (activeEl) {
            const offset = activeEl.offsetTop - sidebar.clientHeight / 2 + activeEl.clientHeight / 2;
            sidebar.scrollTop = offset;
        }
    }
}

function limparSidebarLetraAtiva() {
    document.querySelectorAll(".sidebar-letter").forEach(el => {
        el.classList.remove("active-letter");
        el.style.background = "transparent";
        el.style.border = "none";
        el.style.boxShadow = "none";
    });
}

/* ---------- BUSCA RÁPIDA: índice pré-normalizado + renderização em lotes ---------- */

function pontuarResultado(item, tokenPrincipal) {
    if (item.codigo === tokenPrincipal) return 0;
    if (item.codigo.startsWith(tokenPrincipal)) return 1;
    if (item.nome.startsWith(tokenPrincipal)) return 2;
    if (item.artista.startsWith(tokenPrincipal)) return 3;
    const posicao = item.completo.indexOf(tokenPrincipal);
    return 4 + (posicao >= 0 ? Math.min(posicao, 200) : 200) / 1000;
}

function buscarMusicas(termo) {
    if (!indicesProntos()) construirIndices();

    const tokens = normalizarTermo(termo).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];

    const tokenPrincipal = tokens[0];
    const encontrados = [];

    for (let i = 0; i < indiceBusca.length; i++) {
        const item = indiceBusca[i];
        let combina = true;
        for (let t = 0; t < tokens.length; t++) {
            if (item.completo.indexOf(tokens[t]) === -1) {
                combina = false;
                break;
            }
        }
        if (combina) {
            encontrados.push({ item, pontos: pontuarResultado(item, tokenPrincipal) });
        }
    }

    if (encontrados.length > 1) {
        encontrados.sort((a, b) => a.pontos - b.pontos || a.item.ordem - b.item.ordem);
    }

    return encontrados.map(registro => registro.item.musica);
}

function renderizarResultadosBusca(termo) {
    const area = document.getElementById("resultados-area");
    const catalogo = document.getElementById("catalogo-container");
    const termoLimpo = String(termo || "").trim();

    termoBuscaAtual = termoLimpo;

    if (!area) return;

    if (!termoLimpo) {
        resultadosBuscaCache = [];
        resultadosRenderizados = 0;
        area.innerHTML = "";
        area.style.display = "none";
        if (catalogo) catalogo.style.display = "";
        if (letraAtualSelecionada) renderizarPorLetra(letraAtualSelecionada);
        else renderizarCatalogoVazio();
        return;
    }

    resultadosBuscaCache = buscarMusicas(termoLimpo);
    resultadosRenderizados = 0;

    if (catalogo) catalogo.style.display = "none";
    area.style.display = "";

    const total = resultadosBuscaCache.length;
    const rotulo = `${total} música${total !== 1 ? 's' : ''} para “${escaparHTML(termoLimpo)}”`;

    area.innerHTML = `
        <div class="resultados-head">
            <div class="result-title">RESULTADOS DA BUSCA</div>
            <div class="result-count">${rotulo}</div>
        </div>
        <div class="resultados-lista" id="resultados-lista"></div>
        <button type="button" class="btn-mais-resultados" id="btn-mais-resultados" style="display:none;">Mostrar mais</button>
    `;

    const lista = document.getElementById("resultados-lista");
    if (!lista) return;

    if (total === 0) {
        lista.innerHTML = '<div class="sem-resultados">Nenhuma música encontrada</div>';
        return;
    }

    const btnMais = document.getElementById("btn-mais-resultados");
    if (btnMais) btnMais.addEventListener("click", mostrarMaisResultados);

    renderizarLoteResultados();
}

function renderizarLoteResultados() {
    const lista = document.getElementById("resultados-lista");
    if (!lista) return;

    const total = resultadosBuscaCache.length;
    const limite = Math.min(resultadosRenderizados + RESULTADOS_LOTE, total);
    const fragmento = document.createDocumentFragment();

    for (let i = resultadosRenderizados; i < limite; i++) {
        fragmento.appendChild(criarItemMusica(resultadosBuscaCache[i], true));
    }

    lista.appendChild(fragmento);
    resultadosRenderizados = limite;

    const btnMais = document.getElementById("btn-mais-resultados");
    if (!btnMais) return;

    if (resultadosRenderizados < total) {
        btnMais.style.display = "";
        btnMais.textContent = `Mostrar mais (${total - resultadosRenderizados} restantes)`;
    } else {
        btnMais.style.display = "none";
    }
}

function mostrarMaisResultados() {
    renderizarLoteResultados();
}

function renderizarFavoritas() {
    const container = document.getElementById("favoritas-container");
    if (!container) return;
    
    const favoritas = musicas.filter(m => m.favorita);
    if (favoritas.length === 0) {
        container.innerHTML = '<div class="empty-state">❤️ Nenhuma música favoritada ainda</div>';
        return;
    }
    
    const ordenadas = ordenarPorArtista(favoritas);
    const fragmento = document.createDocumentFragment();
    ordenadas.forEach(musica => fragmento.appendChild(criarItemMusica(musica)));
    container.appendChild(fragmento);
}

function initNavegacao() {
    const navItems = document.querySelectorAll(".nav-item");
    const screens = {
        search: document.getElementById("screen-search"),
        catalogo: document.getElementById("screen-catalogo"),
        favoritas: document.getElementById("screen-favoritas"),
        sugestoes: document.getElementById("screen-sugestoes"),
        reservas: document.getElementById("screen-reservas"),
        sobre: document.getElementById("screen-sobre")
    };
    const sidebar = document.getElementById("sidebar-letters");

    function showScreen(screenName) {
        telaAtual = screenName;
        // Esconde todas as telas
        Object.keys(screens).forEach(key => {
            if (screens[key]) screens[key].classList.remove("active");
        });
        // Mostra a tela selecionada
        if (screens[screenName]) screens[screenName].classList.add("active");
        
        // Atualiza nav items
        navItems.forEach(item => {
            item.classList.remove("active");
            if (item.dataset.screen === screenName) {
                item.classList.add("active");
            }
        });
        
        // Sidebar só aparece na aba Todas (catalogo)
        if (screenName === "catalogo") {
            if (sidebar) sidebar.style.display = "block";

            const input = document.getElementById("search-input");
            const termo = input ? input.value.trim() : "";

            if (termo) {
                // Resultados da busca aparecem aqui, acima do catálogo
                renderizarResultadosBusca(termo);
            } else {
                letraAtualSelecionada = null;
                limparSidebarLetraAtiva();
                atualizarTelaCatalogo();
            }
        } else if (screenName === "favoritas") {
            if (sidebar) sidebar.style.display = "none";
            renderizarFavoritas();
        } else {
            if (sidebar) sidebar.style.display = "none";
        }
    }

    navegarTela = showScreen;

    navItems.forEach(item => {
        item.addEventListener("click", () => {
            showScreen(item.dataset.screen);
        });
    });

}

/* ============================================================
   DESTAQUE: MÚSICAS MAIS PESQUISADAS (TEMPO REAL)
   ============================================================ */

const COLECAO_DESTAQUE = "buscas_destaque";
const LIMITE_DESTAQUE = 6;
const CHAVE_LOCAL_DESTAQUE = "lumake_destaque_buscas";
const MIN_CARACTERES_DESTAQUE = 3;

let destaqueRemoto = [];
let destaqueLocal = {};
let escutaDestaqueAtiva = false;
let timerRegistroDestaque = null;

function normalizarTermo(texto) {
    return String(texto || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim();
}

function escaparHTML(texto) {
    return String(texto || "").replace(/[&<>"']/g, (caractere) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[caractere]));
}

function gerarChaveDestaque(musica) {
    const codigoLimpo = String(musica.codigo || "").replace(/[^A-Za-z0-9_-]/g, "");
    if (codigoLimpo && !/^[-_]+$/.test(codigoLimpo)) return `c${codigoLimpo}`;
    const base = normalizarTermo(`${musica.artista}_${musica.nome}`)
        .replace(/[^a-z0-9_-]/g, "")
        .substring(0, 60);
    return `m${base || "generico"}`;
}

function carregarDestaqueLocal() {
    try {
        const salvo = localStorage.getItem(CHAVE_LOCAL_DESTAQUE);
        const lido = salvo ? JSON.parse(salvo) : {};
        destaqueLocal = (lido && typeof lido === "object") ? lido : {};
    } catch (erro) {
        destaqueLocal = {};
    }
}

function salvarDestaqueLocal() {
    try {
        localStorage.setItem(CHAVE_LOCAL_DESTAQUE, JSON.stringify(destaqueLocal));
    } catch (erro) {
        /* armazenamento indisponível ou cheio */
    }
}

function encontrarMusicaBuscada(termo) {
    const alvo = normalizarTermo(termo);
    if (alvo.length < MIN_CARACTERES_DESTAQUE) return null;

    if (!indicesProntos()) construirIndices();

    let melhor = null;
    let melhorPontos = 0;

    for (let i = 0; i < indiceBusca.length; i++) {
        const item = indiceBusca[i];
        let pontos = 0;
        if (item.codigo && item.codigo === alvo) pontos = 100;
        else if (item.nome === alvo) pontos = 95;
        else if (item.nome.startsWith(alvo)) pontos = 80;
        else if (item.nome.includes(alvo)) pontos = 65;
        else if (item.codigo && item.codigo.startsWith(alvo)) pontos = 60;
        else if (item.artista === alvo) pontos = 55;
        else if (item.artista.startsWith(alvo)) pontos = 45;
        else if (item.artista.includes(alvo)) pontos = 40;

        if (pontos > melhorPontos) {
            melhorPontos = pontos;
            melhor = item.musica;
            if (melhorPontos === 100) break;
        }
    }

    return melhorPontos >= 40 ? melhor : null;
}

function registrarBuscaDestaque(musica) {
    if (!musica) return;

    const chave = gerarChaveDestaque(musica);
    const registro = destaqueLocal[chave] || { contagem: 0 };

    registro.artista = musica.artista;
    registro.nome = musica.nome;
    registro.codigo = musica.codigo;
    registro.contagem = (registro.contagem || 0) + 1;

    destaqueLocal[chave] = registro;
    salvarDestaqueLocal();
    renderizarDestaque();
    sincronizarBuscaDestaque(chave, registro);
}

async function sincronizarBuscaDestaque(chave, registro) {
    if (!temInternet()) return;
    try {
        await setDoc(doc(db, COLECAO_DESTAQUE, chave), {
            artista: registro.artista,
            nome: registro.nome,
            codigo: registro.codigo,
            contagem: increment(1),
            atualizadoEm: Date.now()
        }, { merge: true });
    } catch (erro) {
        console.warn("⚠️ Destaque: sincronização indisponível", erro);
    }
}

function agendarRegistroDestaque(termo, imediato) {
    if (timerRegistroDestaque) clearTimeout(timerRegistroDestaque);

    const limpo = String(termo || "").trim();
    if (limpo.length < MIN_CARACTERES_DESTAQUE) return;

    if (imediato) {
        registrarBuscaDestaque(encontrarMusicaBuscada(limpo));
        return;
    }

    timerRegistroDestaque = setTimeout(() => {
        registrarBuscaDestaque(encontrarMusicaBuscada(limpo));
    }, 1000);
}

function obterDestaqueCombinado() {
    const mapa = new Map();

    destaqueRemoto.forEach((item) => {
        mapa.set(item.chave, {
            chave: item.chave,
            artista: item.artista,
            nome: item.nome,
            codigo: item.codigo,
            contagem: item.contagem || 0
        });
    });

    Object.keys(destaqueLocal).forEach((chave) => {
        const local = destaqueLocal[chave] || {};
        const existente = mapa.get(chave);

        if (existente) {
            existente.contagem = Math.max(existente.contagem || 0, local.contagem || 0);
            existente.artista = existente.artista || local.artista;
            existente.nome = existente.nome || local.nome;
            existente.codigo = existente.codigo || local.codigo;
        } else {
            mapa.set(chave, {
                chave: chave,
                artista: local.artista,
                nome: local.nome,
                codigo: local.codigo,
                contagem: local.contagem || 0
            });
        }
    });

    return [...mapa.values()]
        .filter((item) => item.artista && item.nome && item.contagem > 0)
        .sort((a, b) => (b.contagem - a.contagem) || a.artista.localeCompare(b.artista, "pt"))
        .slice(0, LIMITE_DESTAQUE);
}

function renderizarDestaque() {
    const container = document.getElementById("destaque-lista");
    if (!container) return;

    const lista = obterDestaqueCombinado();

    if (lista.length === 0) {
        container.innerHTML = `
            <div class="destaque-vazio">
                Nenhuma busca registrada ainda.<br>
                As músicas mais procuradas aparecerão aqui em tempo real.
            </div>
        `;
        return;
    }

    container.innerHTML = lista.map((item, indice) => `
        <div class="destaque-item">
            <div class="destaque-pos">${indice + 1}</div>
            <div class="destaque-info">
                <div class="destaque-artista">${escaparHTML(item.artista)}</div>
                <div class="destaque-nome">${escaparHTML(item.nome)}</div>
            </div>
            <div class="destaque-meta">
                <div class="destaque-count">${item.contagem}x</div>
                <div class="destaque-codigo">${escaparHTML(item.codigo || "---")}</div>
            </div>
        </div>
    `).join("");
}

function iniciarEscutaDestaque() {
    if (escutaDestaqueAtiva) return;
    if (!temInternet()) return;

    escutaDestaqueAtiva = true;

    try {
        const consulta = query(
            collection(db, COLECAO_DESTAQUE),
            orderBy("contagem", "desc"),
            limit(LIMITE_DESTAQUE)
        );

        onSnapshot(consulta, (snapshot) => {
            const lista = [];
            snapshot.forEach((documento) => {
                const dados = documento.data() || {};
                lista.push({
                    chave: documento.id,
                    artista: dados.artista || "",
                    nome: dados.nome || "",
                    codigo: dados.codigo || "---",
                    contagem: typeof dados.contagem === "number" ? dados.contagem : 0
                });
            });
            destaqueRemoto = lista;
            renderizarDestaque();
        }, (erro) => {
            console.warn("⚠️ Destaque: leitura em tempo real indisponível", erro);
        });
    } catch (erro) {
        console.warn("⚠️ Destaque: leitura em tempo real indisponível", erro);
    }
}

function iniciarDestaqueBuscas() {
    carregarDestaqueLocal();
    renderizarDestaque();
    iniciarEscutaDestaque();
}

function initPesquisa() {
    const input = document.getElementById("search-input");
    if (!input) return;

    function executarBusca(rolarParaTopo = false) {
        const termo = input.value;
        const temTermo = termo.trim() !== "";

        // Os resultados são exibidos na aba "Todas as músicas"
        if (temTermo && telaAtual !== "catalogo" && typeof navegarTela === "function") {
            termoBuscaAtual = termo.trim();
            navegarTela("catalogo");
            return;
        }

        renderizarResultadosBusca(termo);

        if (rolarParaTopo && telaAtual === "catalogo") {
            const content = document.getElementById("content-area");
            if (content) content.scrollTop = 0;
        }
    }

    function agendarBusca() {
        if (timerBusca) clearTimeout(timerBusca);
        timerBusca = setTimeout(() => {
            timerBusca = null;
            executarBusca();
        }, 130);
    }

    function cancelarBuscaAgendada() {
        if (timerBusca) {
            clearTimeout(timerBusca);
            timerBusca = null;
        }
    }

    input.addEventListener("input", () => {
        agendarBusca();
        agendarRegistroDestaque(input.value, false);
    });

    input.addEventListener("keydown", (evento) => {
        if (evento.key === "Enter") {
            cancelarBuscaAgendada();
            executarBusca(true);
            agendarRegistroDestaque(input.value, true);
        } else if (evento.key === "Escape") {
            cancelarBuscaAgendada();
            input.value = "";
            renderizarResultadosBusca("");
        }
    });
}

function initWhatsApp() {
    const btn = document.getElementById("fale-conosco");
    if (!btn) return;
    const numero = "5519991954968";
    const mensagem = "Olá! Gostaria de mais informações sobre o Lumakê.";
    btn.addEventListener("click", () => {
        window.open(`https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`, "_blank");
    });
}

function initInstagram() {
    const btn = document.getElementById("instagram-btn");
    if (!btn) return;
    btn.addEventListener("click", () => {
        window.open("https://www.instagram.com/lumake.limeira", "_blank");
    });
}

window.enviarNovaSugestao = async function() {
    const nomeInput = document.getElementById("sugestao-nome");
    const comentarioInput = document.getElementById("sugestao-comentario");
    
    if (!nomeInput || !comentarioInput) {
        alert("❌ Campos não encontrados!");
        return false;
    }
    
    const nome = nomeInput.value.trim();
    const comentario = comentarioInput.value.trim();
    
    if (!nome || !comentario) {
        alert("❌ Por favor, preencha seu nome e a sugestão!");
        return false;
    }
    
    if (nome.length < 2) {
        alert("❌ Nome deve ter pelo menos 2 caracteres");
        return false;
    }
    
    const idUnico = Date.now() + "_" + Math.random().toString(36).substring(2, 10);
    
    try {
        const docRef = doc(db, "sugestoes", idUnico);
        await setDoc(docRef, {
            idUnico: idUnico,
            nome: nome,
            comentario: comentario,
            dataEnvio: new Date().toISOString(),
            timestamp: Date.now()
        });
        
        nomeInput.value = "";
        comentarioInput.value = "";
        
        alert(`✅ OBRIGADO, ${nome.toUpperCase()}!\n\nSua sugestão foi enviada com sucesso!\n\n"${comentario.substring(0, 60)}${comentario.length > 60 ? '...' : ''}"\n\nAgradecemos sua contribuição! 🎤🎶`);
        
        return true;
    } catch (erro) {
        console.error("❌ ERRO:", erro);
        alert("❌ Erro ao enviar: " + erro.message);
        return false;
    }
};

const SENHA_ADMIN = "Lumake2024";
let modoAdminAtivo = false;
let notificacoesNaoLidas = 0;

function verificarAdminSalvo() {
    const adminSalvo = localStorage.getItem("lumake_admin_ativado");
    if (adminSalvo === "true") {
        modoAdminAtivo = true;
        adicionarBotaoAdmin();
        console.log("👑 Modo Admin ativado automaticamente!");
    }
}

function ativarModoAdmin() {
    if (modoAdminAtivo) {
        alert("👑 Modo Admin já está ativo!");
        return;
    }
    
    const senha = prompt("🔐 DIGITE A SENHA DE ADMINISTRADOR:");
    
    if (senha === SENHA_ADMIN) {
        modoAdminAtivo = true;
        localStorage.setItem("lumake_admin_ativado", "true");
        adicionarBotaoAdmin();
        alert("✅ MODO ADMINISTRADOR ATIVADO!");
    } else {
        alert("❌ Senha incorreta!");
    }
}

function desativarFuncoesAdmin() {
    if (confirm("⚠️ DESATIVAR MODO ADMIN?\n\nVocê precisará digitar a senha novamente para reativar.")) {
        localStorage.removeItem("lumake_admin_ativado");
        modoAdminAtivo = false;
        alert("✅ Modo Admin desativado!");
        location.reload();
    }
}

function iniciarGestoSecreto() {
    let cliqueCount = 0;
    let timeoutId = null;
    
    const logo = document.querySelector(".logo");
    if (!logo) return;
    
    logo.addEventListener("click", () => {
        if (modoAdminAtivo) return;
        cliqueCount++;
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => { cliqueCount = 0; }, 1000);
        if (cliqueCount === 5) {
            ativarModoAdmin();
            cliqueCount = 0;
        }
    });
}

let PRECO_POR_DIA = 230;
let reservaDiasSelecionados = [];
let reservaHorarioSelecionado = null;
let diasReservadosCache = [];
let anoAtual = new Date().getFullYear();
let mesAtual = new Date().getMonth();

const HORARIOS = [];
for (let h = 8; h <= 22; h++) {
    HORARIOS.push(`${h.toString().padStart(2, '0')}:00`);
    HORARIOS.push(`${h.toString().padStart(2, '0')}:30`);
}

async function carregarDiasReservadosCache() {
    try {
        const snapshot = await getDocs(collection(db, "reservas"));
        diasReservadosCache = [];
        snapshot.forEach((doc) => {
            const data = doc.data();
            if (data.datas) diasReservadosCache.push(...data.datas);
            if (data.dataSelecionada) diasReservadosCache.push(data.dataSelecionada);
        });
        return diasReservadosCache;
    } catch (error) { return []; }
}

async function renderizarCalendario() {
    const container = document.getElementById("calendario-container");
    if (!container) return;
    
    const meses = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
    const diasSemana = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SAB"];
    
    const primeiroDia = new Date(anoAtual, mesAtual, 1);
    const diasNoMes = new Date(anoAtual, mesAtual + 1, 0).getDate();
    const diaSemanaInicio = primeiroDia.getDay();
    
    const mesTitulo = document.getElementById("mes-titulo");
    if (mesTitulo) mesTitulo.innerHTML = `${meses[mesAtual]} ${anoAtual}`;
    
    await carregarDiasReservadosCache();
    
    let html = `<div style="text-align:center; margin-bottom:12px; font-size:11.5px; font-weight:700; letter-spacing:0.6px; color:#c4b5fd;">💰 R$ ${PRECO_POR_DIA},00 por dia</div>`;
    html += `<div style="display:grid; grid-template-columns:repeat(7,1fr); gap:4px; text-align:center; margin-bottom:8px;">`;
    diasSemana.forEach(dia => {
        html += `<div style="color:#a78bfa; font-size:10px; font-weight:800; letter-spacing:0.5px;">${dia}</div>`;
    });
    html += `</div><div style="display:grid; grid-template-columns:repeat(7,1fr); gap:4px;">`;
    
    for (let i = 0; i < diaSemanaInicio; i++) {
        html += `<div style="padding:8px;"></div>`;
    }
    
    for (let dia = 1; dia <= diasNoMes; dia++) {
        const dataAtual = new Date(anoAtual, mesAtual, dia);
        const dataStr = `${anoAtual}-${(mesAtual+1).toString().padStart(2,'0')}-${dia.toString().padStart(2,'0')}`;
        const dataHoje = new Date();
        dataHoje.setHours(0,0,0,0);
        
        let isPassado = dataAtual < dataHoje;
        let isReservado = diasReservadosCache.includes(dataStr);
        let isSelecionado = reservaDiasSelecionados.includes(dataStr);
        
        let corBg = "rgba(255,255,255,0.06)";
        let corTexto = "#f0ecff";
        let corBorder = "rgba(255,255,255,0.10)";
        let cursor = "pointer";
        let onClick = `selecionarDia('${dataStr}')`;
        
        if (isPassado) {
            corBg = "rgba(255,255,255,0.022)";
            corTexto = "#5a5372";
            corBorder = "rgba(255,255,255,0.04)";
            cursor = "not-allowed";
            onClick = "";
        } else if (isReservado) {
            corBg = "rgba(236,72,153,0.16)";
            corTexto = "#ffa8c8";
            corBorder = "rgba(236,72,153,0.45)";
            cursor = "not-allowed";
            onClick = "";
        } else if (isSelecionado) {
            corBg = "rgba(74,222,128,0.18)";
            corTexto = "#4ade80";
            corBorder = "rgba(74,222,128,0.85)";
        }
        
        html += `<div onclick="${onClick}" style="background:${corBg}; padding:8px 3px; border-radius:10px; text-align:center; cursor:${cursor}; border:1px solid ${corBorder}; box-shadow:${isSelecionado ? '0 0 12px rgba(74,222,128,0.35)' : 'none'};">`;
        html += `<div style="color:${corTexto}; font-weight:800; font-size:12.5px; letter-spacing:0.2px;">${dia}</div>`;
        html += `</div>`;
    }
    
    html += `</div>`;
    container.innerHTML = html;
    atualizarResumo();
}

function mesAnterior() {
    mesAtual--;
    if (mesAtual < 0) { mesAtual = 11; anoAtual--; }
    renderizarCalendario();
}

function mesProximo() {
    mesAtual++;
    if (mesAtual > 11) { mesAtual = 0; anoAtual++; }
    renderizarCalendario();
}

window.selecionarDia = function(dataStr) {
    const index = reservaDiasSelecionados.indexOf(dataStr);
    if (index === -1) {
        reservaDiasSelecionados.push(dataStr);
    } else {
        reservaDiasSelecionados.splice(index, 1);
    }
    renderizarCalendario();
    renderizarHorarios();
}

function renderizarHorarios() {
    const container = document.getElementById("lista-horarios");
    if (!container) return;
    
    let html = "";
    HORARIOS.forEach(horario => {
        let isSelected = (reservaHorarioSelecionado === horario);
        html += `<button onclick="selecionarHorario('${horario}')" style="padding:8px 14px; margin:3px; background:${isSelected ? 'linear-gradient(135deg,#4ade80,#22d3ee)' : 'rgba(255,255,255,0.055)'}; color:${isSelected ? '#06251a' : '#e5e0f5'}; border:1px solid ${isSelected ? 'rgba(74,222,128,0.9)' : 'rgba(168,85,247,0.22)'}; border-radius:10px; cursor:pointer; font-size:12px; font-weight:700;">${horario}</button>`;
    });
    container.innerHTML = html;
}

window.selecionarHorario = function(horario) {
    reservaHorarioSelecionado = horario;
    renderizarHorarios();
}

function atualizarResumo() {
    const total = reservaDiasSelecionados.length * PRECO_POR_DIA;
    const diasFormatados = reservaDiasSelecionados.map(data => {
        const partes = data.split("-");
        return `${partes[2]}/${partes[1]}`;
    }).join(", ");
    
    const resumoDatas = document.getElementById("resumo-datas");
    const resumoTotal = document.getElementById("resumo-total");
    
    if (resumoDatas) resumoDatas.innerHTML = diasFormatados || "Nenhuma data selecionada";
    if (resumoTotal) resumoTotal.innerHTML = `R$ ${total},00`;
}

async function confirmarReserva() {
    if (reservaDiasSelecionados.length === 0) {
        alert("❌ Selecione pelo menos uma data!");
        return;
    }
    if (!reservaHorarioSelecionado) {
        alert("❌ Selecione um horário!");
        return;
    }
    
    const total = reservaDiasSelecionados.length * PRECO_POR_DIA;
    const diasFormatados = reservaDiasSelecionados.map(data => {
        const partes = data.split("-");
        return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }).join(", ");
    
    const nome = prompt("👤 Digite seu nome completo:");
    if (!nome) return;
    const telefone = prompt("📱 Digite seu telefone (com DDD):");
    if (!telefone) return;
    const cidade = prompt("📍 Digite sua cidade:");
    if (!cidade) return;
    const endereco = prompt("🏠 Digite seu endereço completo:");
    if (!endereco) return;
    
    const confirmado = confirm(`✅ CONFIRMAR RESERVA?\n\n👤 ${nome}\n📱 ${telefone}\n📍 ${cidade}\n📅 ${diasFormatados}\n🕐 ${reservaHorarioSelecionado}\n💰 R$ ${total},00\n\nPagamento no local.`);
    
    if (confirmado) {
        try {
            const id = Date.now().toString();
            await setDoc(doc(db, "reservas", id), {
                id: id,
                nome: nome,
                telefone: telefone,
                cidade: cidade,
                endereco: endereco,
                datas: reservaDiasSelecionados,
                datasFormatadas: diasFormatados,
                horario: reservaHorarioSelecionado,
                quantidadeDias: reservaDiasSelecionados.length,
                valorTotal: total,
                precoPorDia: PRECO_POR_DIA,
                status: "confirmada",
                criadoEm: new Date().toISOString()
            });
            
            alert(`✅ RESERVA CONFIRMADA!\n\n👤 ${nome}\n📅 ${diasFormatados}\n🕐 ${reservaHorarioSelecionado}\n💰 R$ ${total},00\n\nPagamento no local.\n\nObrigado! 🎤`);
            
            reservaDiasSelecionados = [];
            reservaHorarioSelecionado = null;
            renderizarCalendario();
            renderizarHorarios();
        } catch (erro) {
            alert("❌ Erro ao salvar reserva: " + erro.message);
        }
    }
}
function initTelaReservas() {
    renderizarCalendario();
    renderizarHorarios();
    
    const btnAnterior = document.getElementById("btn-mes-anterior");
    const btnProximo = document.getElementById("btn-mes-proximo");
    const btnConfirmar = document.getElementById("btn-confirmar-reserva");
    
    if (btnAnterior) btnAnterior.onclick = mesAnterior;
    if (btnProximo) btnProximo.onclick = mesProximo;
    if (btnConfirmar) btnConfirmar.onclick = confirmarReserva;
}

function adicionarBotaoAdmin() {
    const screenSobre = document.getElementById("screen-sobre");
    if (!screenSobre || document.getElementById("admin-container-completo")) return;

    const adminContainer = document.createElement("div");
    adminContainer.id = "admin-container-completo";
    adminContainer.innerHTML = `
        <div class="adm-card-topo">
            <span class="material-symbols-rounded" aria-hidden="true">admin_panel_settings</span>
            <div>
                <div class="adm-card-titulo">Painel administrativo</div>
                <div class="adm-card-sub">Sugestões, reservas e ajustes do app</div>
            </div>
        </div>
        <button type="button" class="adm-card-btn" data-adm="abrir">
            <span class="material-symbols-rounded" aria-hidden="true">open_in_new</span>
            <span>Abrir painel</span>
        </button>
    `;

    const botao = adminContainer.querySelector('[data-adm="abrir"]');
    if (botao) botao.addEventListener("click", () => abrirPainelAdmin("sugestoes"));

    screenSobre.appendChild(adminContainer);
}

/* ============================================================
   PAINEL ADMINISTRATIVO (SUGESTÕES + RESERVAS)
   ============================================================ */

let admAbaAtiva = "sugestoes";
let admSugestoes = [];
let admReservas = [];
let admCarregando = false;
let admErro = "";

function admHojeISO() {
    const hoje = new Date();
    const mes = String(hoje.getMonth() + 1).padStart(2, "0");
    const dia = String(hoje.getDate()).padStart(2, "0");
    return `${hoje.getFullYear()}-${mes}-${dia}`;
}

function admParaISO(valor) {
    const texto = String(valor || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
    const br = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (br) return `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`;
    return "";
}

function admFormatarData(valor) {
    const iso = admParaISO(valor);
    if (!iso) return String(valor || "—");
    const partes = iso.split("-");
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function admDatasReserva(reserva) {
    const lista = [];
    if (Array.isArray(reserva.datas)) {
        reserva.datas.forEach(data => { if (data) lista.push(String(data)); });
    } else if (reserva.datas) {
        String(reserva.datas).split(",").forEach(data => { if (data.trim()) lista.push(data.trim()); });
    }
    if (lista.length === 0 && reserva.dataSelecionada) lista.push(String(reserva.dataSelecionada));
    return lista;
}

function admContarDatasPassadas() {
    const hoje = admHojeISO();
    let total = 0;
    admReservas.forEach(reserva => {
        admDatasReserva(reserva).forEach(data => {
            const iso = admParaISO(data);
            if (iso && iso < hoje) total++;
        });
    });
    return total;
}

function garantirPainelAdmin() {
    let overlay = document.getElementById("adm-overlay");
    if (overlay) return overlay;

    overlay = document.createElement("div");
    overlay.id = "adm-overlay";
    overlay.className = "adm-overlay";
    overlay.innerHTML = `
        <div class="adm-caixa" role="dialog" aria-modal="true" aria-label="Painel administrativo do Lumakê">
            <div class="adm-topo">
                <div class="adm-topo-titulo">
                    <span class="material-symbols-rounded" aria-hidden="true">admin_panel_settings</span>
                    <div>
                        <div class="adm-topo-nome">Administração</div>
                        <div class="adm-topo-sub">Lumakê • Karaokê Catálogo</div>
                    </div>
                </div>
                <button type="button" class="adm-fechar" data-adm="fechar" aria-label="Fechar painel">
                    <span class="material-symbols-rounded" aria-hidden="true">close</span>
                </button>
            </div>

            <div class="adm-abas" role="tablist">
                <button type="button" class="adm-aba ativa" data-adm="aba" data-aba="sugestoes" role="tab">
                    <span class="material-symbols-rounded" aria-hidden="true">lightbulb</span>
                    Sugestões
                    <span class="adm-contador" id="adm-cont-sugestoes">0</span>
                </button>
                <button type="button" class="adm-aba" data-adm="aba" data-aba="reservas" role="tab">
                    <span class="material-symbols-rounded" aria-hidden="true">event_available</span>
                    Reservas
                    <span class="adm-contador" id="adm-cont-reservas">0</span>
                </button>
            </div>

            <div class="adm-ferramentas" id="adm-ferramentas"></div>
            <div class="adm-lista" id="adm-lista"></div>

            <div class="adm-rodape">
                <button type="button" class="adm-rodape-btn" data-adm="valor">
                    <span class="material-symbols-rounded" aria-hidden="true">payments</span>
                    <span>Diária</span>
                </button>
                <button type="button" class="adm-rodape-btn" data-adm="carrossel">
                    <span class="material-symbols-rounded" aria-hidden="true">photo_library</span>
                    <span>Carrossel</span>
                </button>
                <button type="button" class="adm-rodape-btn perigo" data-adm="desativar">
                    <span class="material-symbols-rounded" aria-hidden="true">lock</span>
                    <span>Desativar</span>
                </button>
            </div>
        </div>
    `;

    overlay.addEventListener("click", (evento) => {
        if (evento.target === overlay) {
            fecharPainelAdmin();
            return;
        }

        const alvo = evento.target.closest("[data-adm]");
        if (!alvo) return;

        const acao = alvo.dataset.adm;
        if (acao === "fechar") fecharPainelAdmin();
        else if (acao === "aba") admTrocarAba(alvo.dataset.aba);
        else if (acao === "excluir-sugestao") admExcluirSugestao(alvo.dataset.id);
        else if (acao === "excluir-reserva") admExcluirReserva(alvo.dataset.id);
        else if (acao === "limpar-sugestoes") admLimparSugestoes();
        else if (acao === "limpar-reservas") admLimparReservas();
        else if (acao === "passadas") admExcluirDatasPassadas();
        else if (acao === "valor") editarValorDiaria();
        else if (acao === "carrossel") editarCarrosselAdmin();
        else if (acao === "desativar") desativarFuncoesAdmin();
    });

    document.addEventListener("keydown", (evento) => {
        if (evento.key === "Escape") fecharPainelAdmin();
    });

    document.body.appendChild(overlay);
    return overlay;
}

async function abrirPainelAdmin(aba) {
    if (!modoAdminAtivo) {
        const senha = prompt("🔐 Senha do Administrador:");
        if (senha === null) return;
        if (senha !== SENHA_ADMIN) {
            alert("❌ Senha incorreta!");
            return;
        }
        modoAdminAtivo = true;
        localStorage.setItem("lumake_admin_ativado", "true");
        adicionarBotaoAdmin();
    }

    admAbaAtiva = (aba === "reservas") ? "reservas" : "sugestoes";

    const overlay = garantirPainelAdmin();
    overlay.classList.add("aberto");
    document.body.classList.add("adm-travado");

    await admCarregarDados();
}

function fecharPainelAdmin() {
    const overlay = document.getElementById("adm-overlay");
    if (overlay) overlay.classList.remove("aberto");
    document.body.classList.remove("adm-travado");
}

function admTrocarAba(aba) {
    if (!aba || aba === admAbaAtiva) return;
    admAbaAtiva = aba;
    admRenderizar();
}

async function admCarregarDados() {
    admCarregando = true;
    admErro = "";
    admRenderizar();

    try {
        const [snapSugestoes, snapReservas] = await Promise.all([
            getDocs(collection(db, "sugestoes")),
            getDocs(collection(db, "reservas"))
        ]);

        admSugestoes = snapSugestoes.docs
            .map(registro => ({ id: registro.id, ...registro.data() }))
            .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

        admReservas = snapReservas.docs
            .map(registro => ({ id: registro.id, ...registro.data() }))
            .sort((a, b) => String(a.criadoEm || "").localeCompare(String(b.criadoEm || "")));
    } catch (erro) {
        admErro = "Não foi possível carregar os dados: " + erro.message;
    }

    admCarregando = false;
    admRenderizar();
}

function admRenderizar() {
    const overlay = document.getElementById("adm-overlay");
    if (!overlay) return;

    overlay.querySelectorAll(".adm-aba").forEach(aba => {
        aba.classList.toggle("ativa", aba.dataset.aba === admAbaAtiva);
    });

    const contSugestoes = overlay.querySelector("#adm-cont-sugestoes");
    const contReservas = overlay.querySelector("#adm-cont-reservas");
    if (contSugestoes) contSugestoes.textContent = String(admSugestoes.length);
    if (contReservas) contReservas.textContent = String(admReservas.length);

    const ferramentas = overlay.querySelector("#adm-ferramentas");
    const lista = overlay.querySelector("#adm-lista");
    if (!ferramentas || !lista) return;

    if (admCarregando) {
        ferramentas.innerHTML = "";
        lista.innerHTML = `<div class="adm-vazio"><span class="material-symbols-rounded">hourglass_empty</span>Carregando…</div>`;
        return;
    }

    if (admErro) {
        ferramentas.innerHTML = "";
        lista.innerHTML = `<div class="adm-vazio"><span class="material-symbols-rounded">error</span>${escaparHTML(admErro)}</div>`;
        return;
    }

    if (admAbaAtiva === "sugestoes") {
        ferramentas.innerHTML = `
            <div class="adm-tool-info">${admSugestoes.length} sugestão(ões)</div>
            <div class="adm-tool-botoes">
                <button type="button" class="adm-tool perigo" data-adm="limpar-sugestoes" ${admSugestoes.length ? "" : "disabled"}>
                    <span class="material-symbols-rounded">delete_sweep</span> Excluir todas
                </button>
            </div>
        `;

        if (admSugestoes.length === 0) {
            lista.innerHTML = `<div class="adm-vazio"><span class="material-symbols-rounded">inbox</span>Nenhuma sugestão recebida.</div>`;
            return;
        }

        lista.innerHTML = admSugestoes.map(sugestao => {
            const dataEnvio = sugestao.dataEnvio ? String(sugestao.dataEnvio).slice(0, 10) : "";
            return `
                <div class="adm-item">
                    <div class="adm-item-corpo">
                        <div class="adm-item-nome">${escaparHTML(sugestao.nome || "Anônimo")}</div>
                        <div class="adm-item-texto">${escaparHTML(sugestao.comentario || "Sem comentário")}</div>
                        <div class="adm-item-meta">
                            <span class="material-symbols-rounded">schedule</span>${escaparHTML(admFormatarData(dataEnvio))}
                        </div>
                    </div>
                    <button type="button" class="adm-lixeira" data-adm="excluir-sugestao" data-id="${escaparHTML(sugestao.id)}" title="Excluir sugestão" aria-label="Excluir sugestão">
                        <span class="material-symbols-rounded">delete</span>
                    </button>
                </div>
            `;
        }).join("");
        return;
    }

    const passadas = admContarDatasPassadas();

    ferramentas.innerHTML = `
        <div class="adm-tool-info">${admReservas.length} reserva(s) • ${passadas} data(s) passada(s)</div>
        <div class="adm-tool-botoes">
            <button type="button" class="adm-tool" data-adm="passadas" ${passadas ? "" : "disabled"} title="Excluir datas que já passaram">
                <span class="material-symbols-rounded">delete</span> Datas passadas
            </button>
            <button type="button" class="adm-tool perigo" data-adm="limpar-reservas" ${admReservas.length ? "" : "disabled"}>
                <span class="material-symbols-rounded">delete_sweep</span> Excluir todas
            </button>
        </div>
    `;

    if (admReservas.length === 0) {
        lista.innerHTML = `<div class="adm-vazio"><span class="material-symbols-rounded">event_busy</span>Nenhuma reserva encontrada.</div>`;
        return;
    }

    const hoje = admHojeISO();

    lista.innerHTML = admReservas.map(reserva => {
        const datas = admDatasReserva(reserva);
        const chips = datas.map(data => {
            const iso = admParaISO(data);
            const passada = iso && iso < hoje;
            return `<span class="adm-data ${passada ? "passada" : ""}">${escaparHTML(admFormatarData(data))}</span>`;
        }).join("");

        const horario = reserva.horario
            ? `<span class="material-symbols-rounded">schedule</span>${escaparHTML(reserva.horario)}`
            : "";
        const valor = (reserva.valorTotal !== undefined && reserva.valorTotal !== null)
            ? `<span class="material-symbols-rounded">payments</span>R$ ${escaparHTML(String(reserva.valorTotal))},00`
            : "";

        return `
            <div class="adm-item">
                <div class="adm-item-corpo">
                    <div class="adm-item-nome">${escaparHTML(reserva.nome || "Sem nome")}</div>
                    <div class="adm-item-meta">
                        <span class="material-symbols-rounded">call</span>${escaparHTML(reserva.telefone || "—")}
                        ${horario}
                        ${valor}
                    </div>
                    <div class="adm-datas">${chips || '<span class="adm-data">sem data</span>'}</div>
                </div>
                <button type="button" class="adm-lixeira" data-adm="excluir-reserva" data-id="${escaparHTML(reserva.id)}" title="Excluir reserva" aria-label="Excluir reserva">
                    <span class="material-symbols-rounded">delete</span>
                </button>
            </div>
        `;
    }).join("");
}

async function admExcluirSugestao(id) {
    const sugestao = admSugestoes.find(item => item.id === id);
    if (!sugestao) return;

    if (!confirm(`Excluir a sugestão de ${sugestao.nome || "Anônimo"}?`)) return;

    try {
        await deleteDoc(doc(db, "sugestoes", id));
        admSugestoes = admSugestoes.filter(item => item.id !== id);
        admRenderizar();
    } catch (erro) {
        alert("❌ Erro ao excluir: " + erro.message);
    }
}

async function admExcluirReserva(id) {
    const reserva = admReservas.find(item => item.id === id);
    if (!reserva) return;

    if (!confirm(`Excluir a reserva de ${reserva.nome || "Sem nome"}?`)) return;

    try {
        await deleteDoc(doc(db, "reservas", id));
        admReservas = admReservas.filter(item => item.id !== id);
        admRenderizar();
        admAtualizarCalendario();
    } catch (erro) {
        alert("❌ Erro ao excluir: " + erro.message);
    }
}

async function admLimparSugestoes() {
    if (admSugestoes.length === 0) return;
    if (!confirm(`Excluir TODAS as ${admSugestoes.length} sugestões?`)) return;

    try {
        for (const sugestao of admSugestoes) {
            await deleteDoc(doc(db, "sugestoes", sugestao.id));
        }
        admSugestoes = [];
        admRenderizar();
    } catch (erro) {
        alert("❌ Erro ao excluir: " + erro.message);
        await admCarregarDados();
    }
}

async function admLimparReservas() {
    if (admReservas.length === 0) return;
    if (!confirm(`Excluir TODAS as ${admReservas.length} reservas?`)) return;

    try {
        for (const reserva of admReservas) {
            await deleteDoc(doc(db, "reservas", reserva.id));
        }
        admReservas = [];
        admRenderizar();
        admAtualizarCalendario();
    } catch (erro) {
        alert("❌ Erro ao excluir: " + erro.message);
        await admCarregarDados();
    }
}

async function admExcluirDatasPassadas() {
    const hoje = admHojeISO();
    const total = admContarDatasPassadas();

    if (total === 0) {
        alert("✅ Nenhuma data passada para excluir.");
        return;
    }

    if (!confirm(`Excluir ${total} data(s) que já passaram?\n\nReservas sem datas futuras também serão apagadas.`)) return;

    try {
        for (const reserva of admReservas.slice()) {
            const datas = admDatasReserva(reserva);
            const futuras = datas.filter(data => {
                const iso = admParaISO(data);
                return !iso || iso >= hoje;
            });

            if (futuras.length === datas.length) continue;

            if (futuras.length === 0) {
                await deleteDoc(doc(db, "reservas", reserva.id));
            } else {
                const precoDia = Number(reserva.precoPorDia) || PRECO_POR_DIA;
                await setDoc(doc(db, "reservas", reserva.id), {
                    datas: futuras,
                    datasFormatadas: futuras.map(admFormatarData).join(", "),
                    quantidadeDias: futuras.length,
                    valorTotal: futuras.length * precoDia
                }, { merge: true });
            }
        }

        alert(`✅ ${total} data(s) passada(s) removida(s)!`);
        await admCarregarDados();
        admAtualizarCalendario();
    } catch (erro) {
        alert("❌ Erro ao excluir: " + erro.message);
    }
}

async function admAtualizarCalendario() {
    try {
        await carregarDiasReservadosCache();
    } catch (erro) {
        diasReservadosCache = [];
    }
    renderizarCalendario();
}

function editarValorDiaria() {
    const senha = prompt("🔐 Senha do Administrador:");
    if (senha !== SENHA_ADMIN) {
        alert("❌ Senha incorreta!");
        return;
    }
    
    const novoValor = prompt(`💰 VALOR ATUAL: R$ ${PRECO_POR_DIA},00\n\nDigite o novo valor:`);
    if (!novoValor) return;
    const novoValorNum = parseInt(novoValor);
    if (isNaN(novoValorNum) || novoValorNum < 10) {
        alert("❌ Valor inválido!");
        return;
    }
    
    if (confirm(`Alterar para R$ ${novoValorNum},00?`)) {
        PRECO_POR_DIA = novoValorNum;
        localStorage.setItem("lumake_preco_diaria", novoValorNum);
        alert("✅ Valor alterado!");
        renderizarCalendario();
    }
}

function initMonitorConexao() {
    window.addEventListener("online", () => {
        console.log("🟢 Internet conectada");
        atualizarDadosOnline();
    });
    window.addEventListener("offline", () => {
        console.log("🔴 Internet desconectada");
    });
}

/* ============================================================
   BANNER CARROSSEL PROMOCIONAL (HERO CAROUSEL)
   ============================================================ */

const HERO_SLIDES_PADRAO = [
    {
        badge: "Promoção",
        badgeIcon: "local_offer",
        titulo: "De R$300 por R$250",
        sub: "Promoção especial da diária. Garanta o seu horário e cante com a gente!",
        cta: "Aproveitar promoção",
        ctaIcon: "arrow_forward",
        acao: "reservas",
        icone: "local_offer",
        corA: "#7c3aed",
        corB: "#ec4899",
        foto: "https://images.unsplash.com/photo-1516280440614-37939bbacd81?auto=format&fit=crop&w=1200&q=70"
    },

    {
        badge: "Novidade",
        badgeIcon: "auto_awesome",
        titulo: "Nova aba: Mais Pesquisadas",
        sub: "Veja em tempo real as músicas que todo mundo está procurando no Lumakê.",
        cta: "Ver mais pesquisadas",
        ctaIcon: "arrow_forward",
        acao: "search",
        icone: "trending_up",
        corA: "#0e7490",
        corB: "#22d3ee",
        foto: "https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?auto=format&fit=crop&w=1200&q=70"
    },

    {
        badge: "Sua opinião",
        badgeIcon: "queue_music",
        titulo: "Faltou uma música?",
        sub: "Sugira o título e nós adicionamos ao catálogo do Lumakê.",
        cta: "Enviar sugestão",
        ctaIcon: "arrow_forward",
        acao: "sugestoes",
        icone: "queue_music",
        corA: "#be185d",
        corB: "#f472b6",
        foto: "https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?auto=format&fit=crop&w=1200&q=70"
    },
    {
        badge: "Favoritas",
        badgeIcon: "favorite",
        titulo: "Salve o que você ama",
        sub: "Marque as músicas preferidas e encontre tudo em um toque.",
        cta: "Ver favoritas",
        ctaIcon: "arrow_forward",
        acao: "favoritas",
        icone: "favorite",
        corA: "#047857",
        corB: "#4ade80",
        foto: "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1200&q=70"
    }
];

const CHAVE_HERO_LOCAL = "lumake_hero_slides";
const COLECAO_HERO = "carrossel";

let HERO_SLIDES = JSON.parse(JSON.stringify(HERO_SLIDES_PADRAO));
const HERO_INTERVALO = 6000;
const HERO_LIMITE_ARRASTO = 45;

let heroIndice = 0;
let heroTimer = null;
let heroPausado = false;
let heroIniciado = false;
let heroIgnorarClique = false;

function heroPrefereMenosMovimento() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function escaparTextoHero(texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"']/g, (caractere) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[caractere]));
}

function criarSlidesHero() {
    const track = document.getElementById("hero-track");
    const dotsBox = document.getElementById("hero-dots");
    if (!track) return;

    track.innerHTML = HERO_SLIDES.map((slide) => `
        <div class="hero-slide" data-foto="${slide.foto ? "true" : "false"}" style="--hero-a:${slide.corA};--hero-b:${slide.corB};${slide.foto ? `--hero-img:url('${slide.foto}');` : ""}" role="group" aria-roledescription="banner" aria-label="${escaparTextoHero(slide.titulo)}">
            <span class="material-symbols-rounded hero-visual" aria-hidden="true">${slide.icone}</span>
            <div class="hero-body">
                <span class="hero-badge"><span class="material-symbols-rounded" aria-hidden="true">${slide.badgeIcon}</span>${escaparTextoHero(slide.badge)}</span>
                <div class="hero-title">${escaparTextoHero(slide.titulo)}</div>
                <div class="hero-sub">${escaparTextoHero(slide.sub)}</div>
                <button type="button" class="hero-cta" data-acao="${slide.acao}">
                    ${escaparTextoHero(slide.cta)}
                    <span class="material-symbols-rounded" aria-hidden="true">${slide.ctaIcon}</span>
                </button>
            </div>
        </div>
    `).join("");

    if (dotsBox) {
        dotsBox.innerHTML = HERO_SLIDES.map((slide, indice) => `
            <button type="button" class="hero-dot" data-index="${indice}" role="tab" aria-selected="${indice === 0 ? "true" : "false"}" aria-label="Banner ${indice + 1}: ${escaparTextoHero(slide.titulo)}"></button>
        `).join("");
    }
}

function atualizarSlidesHero(animar) {
    const track = document.getElementById("hero-track");
    if (!track) return;

    if (animar === false) {
        track.style.transition = "none";
    }
    track.style.transform = `translate3d(-${heroIndice * 100}%, 0, 0)`;
    if (animar === false) {
        void track.offsetWidth;
        track.style.transition = "";
    }

    document.querySelectorAll("#hero-dots .hero-dot").forEach((dot, indice) => {
        const ativo = indice === heroIndice;
        dot.classList.toggle("active", ativo);
        dot.setAttribute("aria-selected", ativo ? "true" : "false");
    });

    document.querySelectorAll("#hero-track .hero-slide").forEach((slide, indice) => {
        const ativo = indice === heroIndice;
        slide.setAttribute("aria-hidden", ativo ? "false" : "true");
        slide.querySelectorAll(".hero-cta").forEach((cta) => {
            cta.tabIndex = ativo ? 0 : -1;
        });
    });
}

function irParaSlideHero(indice) {
    const total = HERO_SLIDES.length;
    if (!total) return;
    heroIndice = ((indice % total) + total) % total;
    atualizarSlidesHero();
}

function pararAutoplayHero() {
    if (heroTimer) {
        clearTimeout(heroTimer);
        heroTimer = null;
    }
}

function iniciarAutoplayHero() {
    pararAutoplayHero();
    if (heroPausado) return;
    if (heroPrefereMenosMovimento()) return;
    if (HERO_SLIDES.length < 2) return;

    const telaBusca = document.getElementById("screen-search");
    if (telaBusca && !telaBusca.classList.contains("active")) return;

    heroTimer = setTimeout(() => {
        heroIndice = (heroIndice + 1) % HERO_SLIDES.length;
        atualizarSlidesHero();
        iniciarAutoplayHero();
    }, HERO_INTERVALO);
}

function executarAcaoHero(acao) {
    const destinos = ["search", "catalogo", "favoritas", "sugestoes", "reservas"];
    if (!acao || destinos.indexOf(acao) === -1) return;

    const itemNav = document.querySelector(`.nav-item[data-screen="${acao}"]`);
    if (itemNav) {
        itemNav.click();
        return;
    }

    const tela = document.getElementById(`screen-${acao}`);
    if (!tela) return;
    document.querySelectorAll(".screen").forEach((item) => item.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
    tela.classList.add("active");
}

function initHeroCarousel() {
    if (heroIniciado) return;

    const carrossel = document.getElementById("hero-carousel");
    const track = document.getElementById("hero-track");
    if (!carrossel || !track) return;

    heroIniciado = true;

    carregarCarrosselSalvo();
    criarSlidesHero();
    heroIndice = 0;
    atualizarSlidesHero(false);
    sincronizarCarrosselRemoto();

    const botaoPrev = document.getElementById("hero-prev");
    const botaoNext = document.getElementById("hero-next");

    if (botaoPrev) {
        botaoPrev.addEventListener("click", () => {
            irParaSlideHero(heroIndice - 1);
            iniciarAutoplayHero();
        });
    }

    if (botaoNext) {
        botaoNext.addEventListener("click", () => {
            irParaSlideHero(heroIndice + 1);
            iniciarAutoplayHero();
        });
    }

    const dotsBox = document.getElementById("hero-dots");
    if (dotsBox) {
        dotsBox.addEventListener("click", (evento) => {
            const dot = evento.target.closest(".hero-dot");
            if (!dot) return;
            const indice = parseInt(dot.dataset.index, 10);
            if (isNaN(indice)) return;
            irParaSlideHero(indice);
            iniciarAutoplayHero();
        });
    }

    track.addEventListener("click", (evento) => {
        const cta = evento.target.closest(".hero-cta");
        if (!cta) return;
        if (heroIgnorarClique) {
            heroIgnorarClique = false;
            return;
        }
        executarAcaoHero(cta.dataset.acao);
    });

    let inicioX = 0;
    let deltaX = 0;
    let arrastandoAtivo = false;

    const finalizarArrasto = () => {
        if (!arrastandoAtivo) return;
        arrastandoAtivo = false;
        carrossel.classList.remove("dragging");

        const largura = carrossel.clientWidth || 1;
        const limite = Math.max(HERO_LIMITE_ARRASTO, largura * 0.16);

        heroIgnorarClique = Math.abs(deltaX) > 8;

        if (deltaX <= -limite) irParaSlideHero(heroIndice + 1);
        else if (deltaX >= limite) irParaSlideHero(heroIndice - 1);
        else atualizarSlidesHero();

        deltaX = 0;
        iniciarAutoplayHero();
    };

    carrossel.addEventListener("pointerdown", (evento) => {
        if (evento.pointerType === "mouse" && evento.button !== 0) return;
        arrastandoAtivo = true;
        heroIgnorarClique = false;
        inicioX = evento.clientX;
        inicioX = evento.clientX;
        deltaX = 0;
        carrossel.classList.add("dragging");
        pararAutoplayHero();
    });

    carrossel.addEventListener("pointermove", (evento) => {
        if (!arrastandoAtivo) return;
        deltaX = evento.clientX - inicioX;
        const largura = carrossel.clientWidth || 1;
        const deslocamento = (-heroIndice * 100) + (deltaX / largura) * 100;
        track.style.transform = `translate3d(${deslocamento}%, 0, 0)`;
    });

    carrossel.addEventListener("pointerup", finalizarArrasto);
    carrossel.addEventListener("pointercancel", finalizarArrasto);
    carrossel.addEventListener("pointerleave", finalizarArrasto);

    carrossel.addEventListener("pointerenter", (evento) => {
        if (evento.pointerType !== "mouse") return;
        heroPausado = true;
        pararAutoplayHero();
    });

    carrossel.addEventListener("pointerleave", (evento) => {
        if (evento.pointerType !== "mouse") return;
        heroPausado = false;
        iniciarAutoplayHero();
    });

    carrossel.addEventListener("keydown", (evento) => {
        if (evento.key === "ArrowRight") {
            evento.preventDefault();
            irParaSlideHero(heroIndice + 1);
            iniciarAutoplayHero();
        } else if (evento.key === "ArrowLeft") {
            evento.preventDefault();
            irParaSlideHero(heroIndice - 1);
            iniciarAutoplayHero();
        }
    });

    document.addEventListener("visibilitychange", () => {
        if (document.hidden) pararAutoplayHero();
        else iniciarAutoplayHero();
    });

    iniciarAutoplayHero();
}

/* ============================================================
   ADMIN — EDITOR DO CARROSSEL (acesso somente administração)
   ============================================================ */

const CE_ACOES = [
    { valor: "search", rotulo: "Aba Início" },
    { valor: "catalogo", rotulo: "Aba Catálogo" },
    { valor: "favoritas", rotulo: "Aba Favoritas" },
    { valor: "sugestoes", rotulo: "Aba Sugestões" },
    { valor: "reservas", rotulo: "Aba Reservas" }
];

let ceRascunho = [];
let ceIndice = 0;
let ceOverlay = null;

function normalizarSlideHero(modelo, dados) {
    const origem = dados || {};
    const base = modelo || {};
    return {
        badge: typeof origem.badge === "string" ? origem.badge : (base.badge || ""),
        badgeIcon: origem.badgeIcon || base.badgeIcon || "auto_awesome",
        titulo: typeof origem.titulo === "string" ? origem.titulo : (base.titulo || ""),
        sub: typeof origem.sub === "string" ? origem.sub : (base.sub || ""),
        cta: typeof origem.cta === "string" ? origem.cta : (base.cta || ""),
        ctaIcon: origem.ctaIcon || base.ctaIcon || "arrow_forward",
        acao: origem.acao || base.acao || "search",
        icone: origem.icone || base.icone || "auto_awesome",
        corA: origem.corA || base.corA || "#7c3aed",
        corB: origem.corB || base.corB || "#ec4899",
        foto: typeof origem.foto === "string" ? origem.foto : (base.foto || "")
    };
}

function montarSlidesHero(lista) {
    return HERO_SLIDES_PADRAO.map((padrao, indice) => {
        const dados = Array.isArray(lista) ? lista[indice] : null;
        return normalizarSlideHero(padrao, dados);
    });
}

function carregarCarrosselSalvo() {
    try {
        const bruto = localStorage.getItem(CHAVE_HERO_LOCAL);
        if (!bruto) return;
        const lido = JSON.parse(bruto);
        if (Array.isArray(lido) && lido.length) {
            HERO_SLIDES = montarSlidesHero(lido);
        }
    } catch (erro) {
        console.warn("⚠️ Carrossel: dados salvos inválidos", erro);
    }
}

function salvarCarrosselLocal() {
    try {
        localStorage.setItem(CHAVE_HERO_LOCAL, JSON.stringify(HERO_SLIDES));
        return true;
    } catch (erro) {
        alert("⚠️ Não foi possível salvar no aparelho: armazenamento cheio.\nTente uma imagem menor.");
        return false;
    }
}

async function sincronizarCarrosselRemoto() {
    if (!temInternet()) return;
    try {
        const snapshot = await getDocs(collection(db, COLECAO_HERO));
        if (snapshot.empty) return;

        const recebidos = [];
        snapshot.forEach((documento) => {
            const indice = parseInt(documento.id, 10);
            if (!isNaN(indice) && indice >= 0 && indice < HERO_SLIDES_PADRAO.length) {
                recebidos[indice] = documento.data() || {};
            }
        });
        if (!recebidos.length) return;

        HERO_SLIDES = montarSlidesHero(recebidos);
        salvarCarrosselLocal();
        criarSlidesHero();
        heroIndice = 0;
        atualizarSlidesHero(false);
    } catch (erro) {
        console.warn("⚠️ Carrossel: sincronização remota indisponível", erro);
    }
}

async function publicarCarrosselRemoto() {
    if (!temInternet()) return false;
    try {
        for (let indice = 0; indice < HERO_SLIDES.length; indice++) {
            const slide = HERO_SLIDES[indice];
            await setDoc(doc(db, COLECAO_HERO, String(indice)), {
                badge: slide.badge,
                badgeIcon: slide.badgeIcon,
                titulo: slide.titulo,
                sub: slide.sub,
                cta: slide.cta,
                ctaIcon: slide.ctaIcon,
                acao: slide.acao,
                icone: slide.icone,
                corA: slide.corA,
                corB: slide.corB,
                foto: slide.foto || "",
                ordem: indice,
                atualizadoEm: Date.now()
            }, { merge: true });
        }
        return true;
    } catch (erro) {
        console.warn("⚠️ Carrossel: publicação remota indisponível", erro);
        return false;
    }
}

function comprimirImagemHero(arquivo, larguraMaxima, qualidade) {
    const larguraLimite = larguraMaxima || 1100;
    const qualidadeJpeg = qualidade || 0.72;

    return new Promise((resolve, reject) => {
        const leitor = new FileReader();

        leitor.onload = () => {
            const imagem = new Image();

            imagem.onload = () => {
                const larguraOriginal = imagem.width || larguraLimite;
                const alturaOriginal = imagem.height || larguraLimite;
                const escala = Math.min(1, larguraLimite / larguraOriginal);
                const largura = Math.max(1, Math.round(larguraOriginal * escala));
                const altura = Math.max(1, Math.round(alturaOriginal * escala));

                const tela = document.createElement("canvas");
                tela.width = largura;
                tela.height = altura;

                const contexto = tela.getContext("2d");
                if (!contexto) {
                    reject(new Error("Canvas indisponível"));
                    return;
                }

                contexto.drawImage(imagem, 0, 0, largura, altura);
                resolve(tela.toDataURL("image/jpeg", qualidadeJpeg));
            };

            imagem.onerror = () => reject(new Error("Arquivo de imagem inválido"));
            imagem.src = leitor.result;
        };

        leitor.onerror = () => reject(new Error("Falha ao ler o arquivo"));
        leitor.readAsDataURL(arquivo);
    });
}

function fecharEditorCarrossel() {
    if (ceOverlay && ceOverlay.parentNode) {
        ceOverlay.parentNode.removeChild(ceOverlay);
    }
    ceOverlay = null;
}

function cePreencherCampos() {
    if (!ceOverlay) return;

    const slide = ceRascunho[ceIndice] || {};
    const campoBadge = ceOverlay.querySelector("#ce-badge");
    const campoTitulo = ceOverlay.querySelector("#ce-titulo");
    const campoSub = ceOverlay.querySelector("#ce-sub");
    const campoCta = ceOverlay.querySelector("#ce-cta");
    const campoAcao = ceOverlay.querySelector("#ce-acao");
    const preview = ceOverlay.querySelector("#ce-preview");

    if (campoBadge) campoBadge.value = slide.badge || "";
    if (campoTitulo) campoTitulo.value = slide.titulo || "";
    if (campoSub) campoSub.value = slide.sub || "";
    if (campoCta) campoCta.value = slide.cta || "";
    if (campoAcao) campoAcao.value = slide.acao || "search";

    if (preview) {
        if (slide.foto) {
            preview.style.backgroundImage = `url('${slide.foto}')`;
            preview.classList.add("ce-preview-cheia");
            preview.textContent = "";
        } else {
            preview.style.backgroundImage = "none";
            preview.classList.remove("ce-preview-cheia");
            preview.textContent = "Sem foto";
        }
    }

    ceOverlay.querySelectorAll(".ce-tab").forEach((aba, indice) => {
        aba.classList.toggle("active", indice === ceIndice);
    });
}

function ceLerCampos() {
    if (!ceOverlay) return;

    const slide = ceRascunho[ceIndice];
    if (!slide) return;

    const campoBadge = ceOverlay.querySelector("#ce-badge");
    const campoTitulo = ceOverlay.querySelector("#ce-titulo");
    const campoSub = ceOverlay.querySelector("#ce-sub");
    const campoCta = ceOverlay.querySelector("#ce-cta");
    const campoAcao = ceOverlay.querySelector("#ce-acao");

    if (campoBadge) slide.badge = campoBadge.value.trim();
    if (campoTitulo) slide.titulo = campoTitulo.value.trim();
    if (campoSub) slide.sub = campoSub.value.trim();
    if (campoCta) slide.cta = campoCta.value.trim();
    if (campoAcao) slide.acao = campoAcao.value;
}

function ceAplicarNoCarrossel() {
    criarSlidesHero();
    heroIndice = 0;
    atualizarSlidesHero(false);
    iniciarAutoplayHero();
}

async function ceSalvarAlteracoes() {
    ceLerCampos();

    const vazio = ceRascunho.findIndex((slide) => !slide.titulo);
    if (vazio !== -1) {
        alert(`⚠️ O banner ${vazio + 1} está sem título.\nPreencha o título antes de salvar.`);
        ceIndice = vazio;
        cePreencherCampos();
        return;
    }

    HERO_SLIDES = JSON.parse(JSON.stringify(ceRascunho));

    if (!salvarCarrosselLocal()) return;

    ceAplicarNoCarrossel();
    fecharEditorCarrossel();

    alert("✅ Carrossel atualizado!");

    const publicou = await publicarCarrosselRemoto();
    if (!publicou) {
        console.warn("Carrossel salvo apenas neste aparelho (sem internet ou sem permissão).");
    }
}

async function ceTratarArquivo(arquivo) {
    if (!arquivo) return;

    if (!/^image\//.test(arquivo.type || "")) {
        alert("⚠️ Selecione um arquivo de imagem.");
        return;
    }

    try {
        const dados = await comprimirImagemHero(arquivo, 1100, 0.72);
        const slide = ceRascunho[ceIndice];
        if (!slide) return;
        slide.foto = dados;
        cePreencherCampos();
    } catch (erro) {
        alert("❌ Não foi possível usar esta imagem: " + erro.message);
    }
}

function criarEditorCarrossel() {
    fecharEditorCarrossel();

    const overlay = document.createElement("div");
    overlay.id = "ce-overlay";
    overlay.className = "ce-overlay";

    const abas = ceRascunho.map((slide, indice) =>
        `<button type="button" class="ce-tab" data-index="${indice}">Banner ${indice + 1}</button>`
    ).join("");

    const opcoes = CE_ACOES.map((item) =>
        `<option value="${item.valor}">${item.rotulo}</option>`
    ).join("");

    overlay.innerHTML = `
        <div class="ce-panel" role="dialog" aria-modal="true" aria-label="Editor do carrossel">
            <div class="ce-head">
                <div class="ce-title">🎨 Editar Carrossel</div>
                <button type="button" class="ce-close" id="ce-close" aria-label="Fechar">×</button>
            </div>

            <div class="ce-tabs" id="ce-tabs">${abas}</div>

            <div class="ce-body">
                <label class="ce-label" for="ce-badge">Selo (texto pequeno)</label>
                <input class="ce-input" id="ce-badge" maxlength="30" placeholder="Ex.: Promoção">

                <label class="ce-label" for="ce-titulo">Título</label>
                <input class="ce-input" id="ce-titulo" maxlength="52" placeholder="Ex.: De R$300 por R$250">

                <label class="ce-label" for="ce-sub">Subtítulo</label>
                <textarea class="ce-input ce-textarea" id="ce-sub" maxlength="140" placeholder="Descrição curta do banner"></textarea>

                <label class="ce-label" for="ce-cta">Texto do botão</label>
                <input class="ce-input" id="ce-cta" maxlength="34" placeholder="Ex.: Aproveitar promoção">

                <label class="ce-label" for="ce-acao">Ação do botão</label>
                <select class="ce-input" id="ce-acao">${opcoes}</select>

                <label class="ce-label">Imagem de fundo (galeria)</label>
                <div class="ce-img-row">
                    <div class="ce-preview" id="ce-preview">Sem foto</div>
                    <div class="ce-img-actions">
                        <button type="button" class="ce-btn ce-btn-upload" id="ce-upload">📷 Escolher da galeria</button>
                        <button type="button" class="ce-btn ce-btn-ghost" id="ce-remove">🗑️ Remover foto</button>
                        <input type="file" accept="image/*" id="ce-file" hidden>
                    </div>
                </div>
            </div>

            <div class="ce-foot">
                <button type="button" class="ce-btn ce-btn-ghost" id="ce-reset">↺ Padrão</button>
                <button type="button" class="ce-btn ce-btn-save" id="ce-save">💾 Salvar</button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);
    ceOverlay = overlay;

    const botaoFechar = overlay.querySelector("#ce-close");
    const caixaAbas = overlay.querySelector("#ce-tabs");
    const botaoUpload = overlay.querySelector("#ce-upload");
    const campoArquivo = overlay.querySelector("#ce-file");
    const botaoRemover = overlay.querySelector("#ce-remove");
    const botaoReset = overlay.querySelector("#ce-reset");
    const botaoSalvar = overlay.querySelector("#ce-save");

    if (botaoFechar) botaoFechar.addEventListener("click", fecharEditorCarrossel);

    overlay.addEventListener("click", (evento) => {
        if (evento.target === overlay) fecharEditorCarrossel();
    });

    if (caixaAbas) {
        caixaAbas.addEventListener("click", (evento) => {
            const aba = evento.target.closest(".ce-tab");
            if (!aba) return;
            ceLerCampos();
            const indice = parseInt(aba.dataset.index, 10);
            if (isNaN(indice)) return;
            ceIndice = indice;
            cePreencherCampos();
        });
    }

    if (botaoUpload && campoArquivo) {
        botaoUpload.addEventListener("click", () => campoArquivo.click());

        campoArquivo.addEventListener("change", async (evento) => {
            const arquivo = evento.target.files && evento.target.files[0];
            evento.target.value = "";
            await ceTratarArquivo(arquivo);
        });
    }

    if (botaoRemover) {
        botaoRemover.addEventListener("click", () => {
            const slide = ceRascunho[ceIndice];
            if (!slide) return;
            slide.foto = "";
            cePreencherCampos();
        });
    }

    if (botaoReset) {
        botaoReset.addEventListener("click", () => {
            const padrao = HERO_SLIDES_PADRAO[ceIndice];
            if (!padrao) return;
            if (!confirm(`Restaurar o conteúdo padrão do banner ${ceIndice + 1}?`)) return;
            ceRascunho[ceIndice] = JSON.parse(JSON.stringify(padrao));
            cePreencherCampos();
        });
    }

    if (botaoSalvar) botaoSalvar.addEventListener("click", ceSalvarAlteracoes);

    cePreencherCampos();
}

function editarCarrosselAdmin() {
    if (!modoAdminAtivo) {
        alert("🔒 Apenas administradores podem editar o carrossel.");
        return;
    }

    const senha = prompt("🔐 Senha do Administrador:");
    if (senha !== SENHA_ADMIN) {
        alert("❌ Senha incorreta!");
        return;
    }

    ceRascunho = JSON.parse(JSON.stringify(HERO_SLIDES));
    ceIndice = 0;
    criarEditorCarrossel();
}

async function iniciarApp() {
    console.log("🚀 Iniciando Lumakê...");
    
    const precoSalvo = localStorage.getItem("lumake_preco_diaria");
    if (precoSalvo) PRECO_POR_DIA = parseInt(precoSalvo);
    
    verificarAdminSalvo();
    
    await carregarMusicasDaPlanilha();
    carregarFavoritos();
    construirIndices();
    
    renderizarSidebarLetras();
    renderizarResultadosBusca("");
    renderizarFavoritas();
    initNavegacao();
    initPesquisa();
    iniciarDestaqueBuscas();
    initHeroCarousel();
    initWhatsApp();
    initInstagram();
    initMonitorConexao();
    initTelaReservas();

    const btnSugestao = document.getElementById("enviar-sugestao");
    if (btnSugestao) btnSugestao.onclick = window.enviarNovaSugestao;

    iniciarGestoSecreto();
    
    // Grava o cache ao sair/fechar a página (sem travar a digitação)
    window.addEventListener("pagehide", salvarCacheAgora);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") salvarCacheAgora();
    });
    console.log("✅ Lumakê pronto!");
}

iniciarApp();

window.renderizarPorLetra = renderizarPorLetra;
window.abrirPainelAdmin = abrirPainelAdmin;
window.fecharPainelAdmin = fecharPainelAdmin;
window.verTodasSugestoes = () => abrirPainelAdmin("sugestoes");
window.excluirSugestaoEspecifica = () => abrirPainelAdmin("sugestoes");
window.limparTodasSugestoes = () => abrirPainelAdmin("sugestoes");
window.verReservasAdmin = () => abrirPainelAdmin("reservas");
window.limparTodasReservas = () => abrirPainelAdmin("reservas");
window.editarValorDiaria = editarValorDiaria;
window.desativarFuncoesAdmin = desativarFuncoesAdmin;
window.editarCarrosselAdmin = editarCarrosselAdmin;
