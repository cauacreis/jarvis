"""Serviço de voz do JARVIS: ouve e fala, só neste computador e só com o processador.

Ouvir: o Silero (detector de fala) acompanha o microfone em pedaços de 32 ms e o
Parakeet transcreve cada fala em décimos de segundo. Falar: o Pocket TTS entrega o
áudio em fluxo, então a voz começa antes de a frase estar inteira. Os modelos ficam
na pasta modelos/ e nada sai do computador.

Conversa com o servidor do app pela entrada e saída padrão, em quadros de
1 byte de tipo, 4 bytes de tamanho (little-endian) e o conteúdo:
  J  JSON: comandos (servidor -> serviço) e eventos (serviço -> servidor)
  A  áudio do microfone: PCM 16 bits, 16 kHz, mono
  T  um áudio inteiro para transcrever: 4 bytes com o número do pedido + PCM como no A
  P  áudio da voz: 4 bytes com o número da frase + PCM 16 bits, 24 kHz, mono.
     Uma frase chega em vários quadros; o evento voz_fim diz que ela acabou.

Outros modos, para o instalador:
  --preparar   deixa o reconhecimento pronto para carregar rápido
  --medir      fala uma frase, ouve de volta e mede os dois
"""

from __future__ import annotations

import argparse
import json
import os
import re
import struct
import sys
import threading
import time
import unicodedata
import wave
from collections import OrderedDict, deque
from concurrent.futures import Future, ThreadPoolExecutor

# Nada de rede depois de instalado: os modelos são lidos da pasta local.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

AQUI = os.path.dirname(os.path.abspath(__file__))
TAXA_MIC = 16_000
TAXA_VOZ = 24_000
PEDACO = 512  # amostras por decisão do detector (32 ms a 16 kHz)
PEDACO_MS = PEDACO * 1000 // TAXA_MIC
VOZES = ("javert", "george", "stuart_bell", "charles", "anna", "caro_davy", "vera", "azelma")
PARAKEET = ("encoder-model.int8.onnx", "decoder_joint-model.int8.onnx")

LETRAS = set("abcdefghijklmnopqrstuvwxyzáâãàçéêíóôõúü")
CONECTORES = (
    "e", "mas", "porque", "porquê", "então", "entao", "tipo", "que", "ou", "pra", "para",
    "com", "de", "do", "da", "dos", "das", "no", "na", "nos", "nas", "em", "um", "uma",
    "o", "a", "os", "as", "se", "quando", "como", "só", "so", "aí", "ai", "assim", "mais",
    "também", "tambem", "pelo", "pela", "por", "meu", "minha", "seu", "sua",
)


def normalizar(texto: str) -> str:
    sem_acento = "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", "", sem_acento.lower())).strip()


def termina_aberta(texto: str) -> bool:
    """A fala parece incompleta: termina em vírgula ou numa palavra de ligação."""
    t = texto.strip()
    if not t:
        return False
    if t.endswith((",", "-", "...", "…", ":")):
        return True
    palavras = t.lower().split()
    return bool(palavras) and palavras[-1].strip(".,;:?!") in CONECTORES


# Quadros na entrada e na saída


class Saida:
    def __init__(self, fd: int):
        if sys.platform == "win32":
            import msvcrt

            msvcrt.setmode(fd, os.O_BINARY)
        self.arquivo = os.fdopen(fd, "wb", buffering=0)
        self.trava = threading.Lock()

    def quadro(self, tipo: bytes, dados: bytes) -> None:
        bloco = memoryview(tipo + struct.pack("<I", len(dados)) + dados)
        with self.trava:
            while bloco:
                escrito = self.arquivo.write(bloco)
                bloco = bloco[escrito:]

    def evento(self, **campos) -> None:
        self.quadro(b"J", json.dumps(campos, ensure_ascii=False).encode("utf-8"))

    def audio(self, ident: int, pcm: bytes) -> None:
        self.quadro(b"P", struct.pack("<I", ident) + pcm)


def ler_exato(arquivo, n: int) -> bytes:
    partes = []
    while n:
        bloco = arquivo.read(n)
        if not bloco:
            raise EOFError
        partes.append(bloco)
        n -= len(bloco)
    return b"".join(partes)


# Modelos


def nucleos() -> int:
    return max(2, (os.cpu_count() or 4) // 2)


def ter_prioridade() -> None:
    """O modelo de linguagem ocupa todos os núcleos; a voz passa na frente para não engasgar."""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x8000)


def opcoes_onnx(otimizar: bool):
    import onnxruntime as ort

    opcoes = ort.SessionOptions()
    opcoes.intra_op_num_threads = nucleos()
    opcoes.log_severity_level = 3
    # Sem isto, processador sem VNNI (quase todo notebook) estoura as contas de 8 bits
    # e o reconhecimento devolve lixo.
    opcoes.add_session_config_entry("session.x64quantprecision", "1")
    nivel = ort.GraphOptimizationLevel
    opcoes.graph_optimization_level = nivel.ORT_ENABLE_EXTENDED if otimizar else nivel.ORT_DISABLE_ALL
    return opcoes


def preparar_parakeet(modelos: str) -> None:
    """Otimiza uma vez e guarda pronto: a carga cai de uns 20 segundos para 1."""
    import onnxruntime as ort

    pasta = os.path.join(modelos, "parakeet")
    for nome in PARAKEET:
        bruto = os.path.join(pasta, f"original-{nome}")
        pronto = os.path.join(pasta, nome)
        if not os.path.isfile(bruto):
            continue
        opcoes = opcoes_onnx(otimizar=True)
        opcoes.optimized_model_filepath = pronto + ".parte"
        ort.InferenceSession(bruto, opcoes, providers=["CPUExecutionProvider"])
        os.replace(pronto + ".parte", pronto)
        os.remove(bruto)


def carregar_parakeet(modelos: str):
    import onnx_asr

    pasta = os.path.join(modelos, "parakeet")
    return onnx_asr.load_model(
        "nemo-parakeet-tdt-0.6b-v3",
        pasta,
        quantization="int8",
        sess_options=opcoes_onnx(otimizar=False),
        providers=["CPUExecutionProvider"],
    )


def importar_pocket():
    """O Pocket puxa um compilador do PyTorch e o SciPy, que só servem para treinar e para
    copiar vozes de gravações. Sem carregar os dois, a voz liga em metade do tempo."""
    import types

    import torch

    # Nada aqui é compilado, então "não compile isto" não precisa fazer nada.
    torch.compiler.disable = lambda fn=None, *_a, **_k: fn if fn is not None else (lambda f: f)
    if "scipy" not in sys.modules:
        nomes = ("scipy", "scipy.signal", "scipy.io", "scipy.io.wavfile")
        vazios = {nome: types.ModuleType(nome) for nome in nomes}
        vazios["scipy.signal"].resample_poly = None
        vazios["scipy"].signal, vazios["scipy"].io = vazios["scipy.signal"], vazios["scipy.io"]
        vazios["scipy.io"].wavfile = vazios["scipy.io.wavfile"]
        sys.modules.update(vazios)
    import pocket_tts

    return pocket_tts


def carregar_pocket(modelos: str):
    """O modelo da voz, com os caminhos trocados para a pasta local."""
    pocket_tts = importar_pocket()
    import torch

    torch.set_num_threads(min(3, nucleos()))
    pasta = os.path.join(modelos, "pocket")
    with open(os.path.join(os.path.dirname(pocket_tts.__file__), "config", "portuguese.yaml"), encoding="utf-8") as f:
        config = f.read()
    pesos = json.dumps(os.path.join(pasta, "model.safetensors"))
    config = re.sub(r"(?m)^(weights_path(?:_without_voice_cloning)?:).*$", lambda m: f"{m[1]} {pesos}", config)
    config = re.sub(r"(?m)^(\s*tokenizer_path:).*$", lambda m: f"{m[1]} {json.dumps(os.path.join(pasta, 'tokenizer.json'))}", config)
    local = os.path.join(pasta, "config-local.yaml")
    with open(local, "w", encoding="utf-8") as f:
        f.write(config)
    return pocket_tts.TTSModel.load_model(config=local, quantize=True)


def ler_wav(caminho: str, np):
    with wave.open(caminho, "rb") as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0


# Ouvir


class Detector:
    """Silero em fluxo: a probabilidade de fala a cada 512 amostras (32 ms)."""

    CONTEXTO = 64

    def __init__(self, modelos: str):
        import numpy as np
        import onnxruntime

        self.np = np
        opcoes = onnxruntime.SessionOptions()
        opcoes.inter_op_num_threads = 1
        opcoes.intra_op_num_threads = 1
        opcoes.log_severity_level = 4
        self.sessao = onnxruntime.InferenceSession(
            os.path.join(modelos, "silero-vad.onnx"), providers=["CPUExecutionProvider"], sess_options=opcoes
        )
        self.taxa = np.array(TAXA_MIC, dtype=np.int64)
        self.zerar()

    def zerar(self) -> None:
        np = self.np
        self.estado = np.zeros((2, 1, 128), dtype=np.float32)
        self.contexto = np.zeros(self.CONTEXTO, dtype=np.float32)
        self.resto = np.zeros(0, dtype=np.float32)

    def alimentar(self, amostras):
        """Devolve pares (pedaço de áudio, probabilidade de fala)."""
        np = self.np
        self.resto = np.concatenate([self.resto, amostras])
        saida = []
        while len(self.resto) >= PEDACO:
            pedaco = self.resto[:PEDACO]
            self.resto = self.resto[PEDACO:]
            entrada = np.concatenate([self.contexto, pedaco])[None, :]
            prob, self.estado = self.sessao.run(None, {"input": entrada, "state": self.estado, "sr": self.taxa})
            self.contexto = pedaco[-self.CONTEXTO :]
            saida.append((pedaco, float(np.asarray(prob).reshape(-1)[0])))
        return saida


class Transcritor:
    """Parakeet, preso ao português.

    Ele reconhece o idioma sozinho e às vezes erra: "oi" virava "ой", e uma fala inteira
    podia começar com um código sem sentido. Duas defesas: a fala vai atrás de um trechinho
    gravado em português, que depois é descartado, e sinais que não existem em português
    são proibidos. Com as duas, 59 de 60 falas de uma ou duas palavras saem certas; sem
    elas, 48.
    """

    COM_TRECHO_ATE_S = 20.0
    PAUSA_S = 0.3

    def __init__(self, modelo, prefixo, np):
        self.np = np
        self.modelo = modelo
        self.com_tempos = modelo.with_timestamps()
        self.fila = ThreadPoolExecutor(max_workers=1, thread_name_prefix="parakeet")
        self.prefixo = np.concatenate([prefixo, np.zeros(int(self.PAUSA_S * TAXA_MIC), dtype=np.float32)])
        self.ultimo_tempo = 0.0
        self._prender_ao_portugues()

    def _prender_ao_portugues(self) -> None:
        asr = self.modelo.asr
        proibidos = self.np.zeros(asr._vocab_size, dtype=self.np.float32)
        for ident, sinal in asr._vocab.items():
            if any(c.isalpha() and c.lower() not in LETRAS for c in sinal):
                proibidos[ident] = -1e9
        original = asr._decode

        def decodificar(sinais, estado, trecho):
            notas, passo, novo = original(sinais, estado, trecho)
            return notas + proibidos, passo, novo

        asr._decode = decodificar

    def pedir(self, audio) -> Future:
        return self.fila.submit(self.transcrever, audio)

    def transcrever(self, audio) -> dict:
        inicio = time.perf_counter()
        if len(audio) < self.COM_TRECHO_ATE_S * TAXA_MIC:
            r = self.com_tempos.recognize(self.np.concatenate([self.prefixo, audio]), sample_rate=TAXA_MIC)
            corte = len(self.prefixo) / TAXA_MIC - 0.1
            texto = "".join(s for s, t in zip(r.tokens or [], r.timestamps or []) if t >= corte)
        else:
            texto = self.modelo.recognize(audio, sample_rate=TAXA_MIC)
        self.ultimo_tempo = time.perf_counter() - inicio
        # Sobras possíveis no começo: o ponto final do trechinho e o código que o modelo inventa.
        texto = re.sub(r"\s+", " ", texto.replace("<unk>", " ")).strip().lstrip(".,;:!? ")
        texto = re.sub(r"^(?=[A-Z0-9]*\d)[A-Z0-9]{5,} ?(?=\w|$)", "", texto)
        return {"texto": texto, "segundos": round(self.ultimo_tempo, 2)}


class Ouvido:
    """Decide quando a pessoa começou e terminou de falar, e entrega o texto."""

    LIMIAR = 0.5
    LIMIAR_DURANTE_VOZ = 0.75  # com o assistente falando, só fala clara interrompe
    SILENCIO = 0.35
    INICIO = 3  # pedaços seguidos para começar (96 ms)
    INICIO_DURANTE_VOZ = 12  # cerca de 0,4 s
    PRE_MS = 400  # áudio guardado de antes do início, para não cortar a primeira sílaba
    MIN_FALA_MS = 160
    PALPITE_MS = 256  # começa a transcrever nesta pausa, antes de ter certeza do fim
    # Medido com brasileiros lendo: 640 ms de silêncio cortam 6% das pausas no meio da
    # frase; 500 ms cortariam 37%.
    FIM_MS = 640
    FIM_SEM_PONTO_MS = 900  # a frase não soou terminada
    FIM_ABERTA_MS = 1800  # terminou em "e", "mas", vírgula: espera mais
    MAX_FALA_S = 45
    PARCIAL_S = 0.9

    def __init__(self, saida: Saida, transcritor: Transcritor, detector: Detector, np):
        self.saida = saida
        self.transcritor = transcritor
        self.np = np
        self.detector = detector
        self.modo = "maos-livres"
        self.mudo = False
        self.assistente_falando = False
        self.apertado = False
        # Falas já encerradas esperando o texto, na ordem em que foram ditas.
        self.pendentes: deque = deque()
        self.zerar()

    def zerar(self) -> None:
        """Recomeça a fala atual; as falas que já estão sendo transcritas seguem."""
        self.estado = "silencio"
        # Com o assistente falando, a fala só é aceita depois de 0,4 s: o que veio antes também conta.
        self.pre: deque = deque(maxlen=self.PRE_MS // PEDACO_MS + self.INICIO_DURANTE_VOZ)
        self.fala: list = []
        self.seguidos = 0
        self.silencio_ms = 0
        self.fala_ms = 0
        self.palpite: Future | None = None
        self.limite: int | None = None
        self.parcial: Future | None = None
        self.ultimo_parcial = time.monotonic()

    # Comandos

    def configurar(self, cmd: dict) -> None:
        if "assistenteFalando" in cmd:
            self.assistente_falando = bool(cmd["assistenteFalando"])
        if "mudo" in cmd and bool(cmd["mudo"]) != self.mudo:
            self.mudo = bool(cmd["mudo"])
            self.zerar()
        if "modo" in cmd and cmd["modo"] in ("maos-livres", "aperte") and cmd["modo"] != self.modo:
            self.modo = cmd["modo"]
            self.zerar()

    def apertar(self, baixo: bool) -> None:
        if self.modo != "aperte":
            return
        if baixo and not self.apertado:
            self.zerar()
            self.apertado = True
            self.estado = "fala"
            self.saida.evento(ev="fala_inicio", durante_voz=self.assistente_falando)
        elif not baixo and self.apertado:
            self.apertado = False
            if self.fala_ms >= self.MIN_FALA_MS:
                self.finalizar()
            else:
                self.saida.evento(ev="descartado", motivo="curta")
                self.zerar()

    # Áudio

    def alimentar(self, pcm: bytes) -> None:
        np = self.np
        self.checar_final()
        if self.mudo:
            return
        amostras = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
        for pedaco, prob in self.detector.alimentar(amostras):
            if self.modo == "aperte":
                if self.apertado:
                    self.fala.append(pedaco)
                    if prob >= self.SILENCIO:
                        self.fala_ms += PEDACO_MS
                    self.talvez_parcial()
                continue
            self.passo(pedaco, prob)
        self.checar_final()

    def passo(self, pedaco, prob: float) -> None:
        if self.estado == "silencio":
            self.pre.append(pedaco)
            limiar = self.LIMIAR_DURANTE_VOZ if self.assistente_falando else self.LIMIAR
            inicio = self.INICIO_DURANTE_VOZ if self.assistente_falando else self.INICIO
            if prob >= limiar:
                self.seguidos += 1
            elif prob < self.SILENCIO:
                self.seguidos = 0
            if self.seguidos >= inicio:
                self.estado = "fala"
                self.fala = list(self.pre)[-(self.PRE_MS // PEDACO_MS + self.seguidos) :]
                self.fala_ms = self.seguidos * PEDACO_MS
                self.silencio_ms = 0
                self.ultimo_parcial = time.monotonic()
                self.saida.evento(ev="fala_inicio", durante_voz=self.assistente_falando)
            return

        self.fala.append(pedaco)
        if prob >= self.SILENCIO:
            self.fala_ms += PEDACO_MS
            if self.silencio_ms:
                # Voltou a falar: o palpite e a espera combinada não valem mais.
                self.silencio_ms = 0
                self.palpite = None
                self.limite = None
            self.talvez_parcial()
        else:
            self.silencio_ms += PEDACO_MS

        if len(self.fala) * PEDACO_MS >= self.MAX_FALA_S * 1000:
            self.finalizar()
            return
        if self.silencio_ms >= self.PALPITE_MS and self.palpite is None and self.fala_ms >= self.MIN_FALA_MS:
            self.palpite = self.transcritor.pedir(self.audio())
            self.saida.evento(ev="fala_pausa")
        if self.silencio_ms < self.FIM_MS:
            return
        if self.fala_ms < self.MIN_FALA_MS:
            self.saida.evento(ev="descartado", motivo="curta")
            self.zerar()
            return
        if self.palpite is None:
            self.finalizar()
            return
        if not self.palpite.done():
            return  # espera o palpite, que já está quase pronto
        if self.limite is None:
            texto = self.texto_de(self.palpite)
            if termina_aberta(texto):
                self.limite = self.FIM_ABERTA_MS
                self.saida.evento(ev="fala_aberta")
            else:
                self.limite = self.FIM_MS if not texto or texto.endswith((".", "?", "!")) else self.FIM_SEM_PONTO_MS
        if self.silencio_ms >= self.limite:
            self.finalizar(self.palpite)

    def talvez_parcial(self) -> None:
        """O que já deu para entender, enquanto a pessoa ainda fala."""
        if self.palpite is not None or (self.parcial and not self.parcial.done()):
            return
        agora = time.monotonic()
        # Fala comprida demora mais para reler: o intervalo cresce junto.
        if agora - self.ultimo_parcial < max(self.PARCIAL_S, 3 * self.transcritor.ultimo_tempo):
            return
        self.ultimo_parcial = agora
        futuro = self.transcritor.pedir(self.audio())
        self.parcial = futuro

        def mostrar(f: Future) -> None:
            if f is self.parcial and self.estado == "fala":
                texto = self.texto_de(f)
                if texto:
                    self.saida.evento(ev="parcial", texto=texto)

        futuro.add_done_callback(mostrar)

    def audio(self):
        return self.np.concatenate(self.fala) if self.fala else self.np.zeros(0, dtype=self.np.float32)

    @staticmethod
    def texto_de(futuro: Future) -> str:
        try:
            return futuro.result().get("texto", "")
        except Exception:
            return ""

    def finalizar(self, pronto: Future | None = None) -> None:
        """Encerra a fala atual e já volta a ouvir: o texto sai quando ficar pronto."""
        futuro = pronto or self.transcritor.pedir(self.audio())
        duracao = round(len(self.fala) * PEDACO_MS / 1000, 1)
        self.pendentes.append((futuro, duracao))
        self.saida.evento(ev="fala_fim", segundosFala=duracao)
        self.zerar()

    def checar_final(self) -> None:
        while self.pendentes and self.pendentes[0][0].done():
            futuro, duracao = self.pendentes.popleft()
            try:
                resultado = futuro.result()
            except Exception as erro:
                self.saida.evento(ev="erro", mensagem=f"Falha ao transcrever: {erro}")
                continue
            texto = resultado["texto"]
            if not normalizar(texto):
                self.saida.evento(ev="descartado", motivo="ruido", texto=texto)
                continue
            self.saida.evento(ev="final", texto=texto, segundosFala=duracao, segundosTranscricao=resultado["segundos"])


class Ditado:
    """Um áudio inteiro, de uma mensagem: corta nas pausas, transcreve em partes e avisa o andamento."""

    PARTE_MAX_S = 18.0  # o reconhecimento acerta mais em trechos curtos
    PARTE_MIN_S = 4.0
    PAUSA_MS = 320
    PARAGRAFO_MS = 2500  # pausa longa: o assunto respirou, e o texto também
    BUSCA_S = 4.0

    def __init__(self, saida: Saida, transcritor: Transcritor, detector: Detector, np):
        self.saida = saida
        self.transcritor = transcritor
        self.detector = detector
        self.np = np
        self.fila = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ditado")
        self.cancelados: set = set()

    def pedir(self, ident: int, pcm: bytes) -> None:
        self.fila.submit(self.transcrever, ident, pcm)

    def cancelar(self, ident: int) -> None:
        self.cancelados.add(ident)

    def transcrever(self, ident: int, pcm: bytes) -> None:
        np = self.np
        inicio = time.perf_counter()
        try:
            audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
            texto, pos = "", 0
            while pos < len(audio):
                if ident in self.cancelados:
                    return
                fim, tem_fala, pausa_longa = self.cortar(audio, pos)
                if tem_fala:
                    parte = self.transcritor.pedir(audio[pos:fim]).result()["texto"]
                    if parte:
                        texto += parte + ("\n\n" if pausa_longa else " ")
                pos = fim
                self.saida.evento(ev="transcricao", id=ident, feito=round(pos / len(audio), 3))
            texto = re.sub(r" *\n\n *", "\n\n", texto).strip()
            self.saida.evento(ev="transcricao_fim", id=ident, texto=texto, segundos=round(time.perf_counter() - inicio, 2))
        except Exception as erro:
            self.saida.evento(ev="transcricao_erro", id=ident, mensagem=str(erro))
        finally:
            self.cancelados.discard(ident)

    def cortar(self, audio, pos: int):
        """Onde a parte que começa em pos acaba: (fim, tem fala, acaba numa pausa longa).

        De preferência na última pausa antes do limite; sem pausa, no ponto mais quieto perto dele.
        """
        np = self.np
        trecho = audio[pos : pos + int(self.PARTE_MAX_S * TAXA_MIC)]
        self.detector.zerar()
        probs = np.array([p for _, p in self.detector.alimentar(trecho)], dtype=np.float32)
        ultimo = pos + len(trecho) >= len(audio)
        if not len(probs):
            return len(audio), False, False
        quieto = probs < Ouvido.SILENCIO
        corte, i = None, 0
        while i < len(probs):
            if not quieto[i]:
                i += 1
                continue
            j = i
            while j < len(probs) and quieto[j]:
                j += 1
            duracao = (j - i) * PEDACO_MS
            meio = (i + j) // 2
            fala_antes = self.tem_fala(probs[:i])
            if fala_antes and duracao >= self.PARAGRAFO_MS and j < len(probs):
                return pos + meio * PEDACO, True, True
            if duracao >= self.PAUSA_MS and meio * PEDACO_MS >= self.PARTE_MIN_S * 1000:
                corte = meio
            i = j
        if ultimo:
            return len(audio), self.tem_fala(probs), False
        if corte is None:
            busca = int(self.BUSCA_S * 1000 / PEDACO_MS)
            corte = len(probs) - busca + int(np.argmin(np.convolve(probs[-busca:], np.ones(3) / 3, "same")))
        return pos + max(1, corte) * PEDACO, self.tem_fala(probs[:corte]), False

    @staticmethod
    def tem_fala(probs) -> bool:
        seguidos = 0
        for p in probs:
            seguidos = seguidos + 1 if p >= Ouvido.LIMIAR else 0
            if seguidos >= Ouvido.INICIO:
                return True
        return False


# Falar


class Ritmo:
    """Acelera ou desacelera a voz sem mudar o tom, em fluxo (WSOLA)."""

    JANELA = 720  # 30 ms
    SALTO = 360
    BUSCA = 160

    def __init__(self, velocidade: float, np):
        self.np = np
        self.velocidade = velocidade
        self.janela = np.hanning(self.JANELA + 1)[:-1].astype(np.float32)
        self.entrada = np.zeros(0, dtype=np.float32)
        self.pos = 0.0
        self.cauda = None  # segunda metade da última janela, à espera da próxima
        self.esperado = None  # o que viria a seguir no som original

    def passar(self, bloco, fim: bool = False):
        np = self.np
        self.entrada = np.concatenate([self.entrada, bloco])
        saida = []
        while True:
            base = int(self.pos)
            if base + self.BUSCA + self.JANELA + self.SALTO > len(self.entrada):
                break
            inicio = base
            if self.esperado is not None:
                de = max(0, base - self.BUSCA)
                trecho = self.entrada[de : base + self.BUSCA + self.SALTO]
                inicio = de + int(np.argmax(np.correlate(trecho, self.esperado, "valid")))
            quadro = self.entrada[inicio : inicio + self.JANELA] * self.janela
            saida.append(quadro[: self.SALTO] + (self.cauda if self.cauda is not None else 0))
            self.cauda = quadro[self.SALTO :]
            self.esperado = self.entrada[inicio + self.SALTO : inicio + 2 * self.SALTO]
            self.pos += self.SALTO * self.velocidade
        sobra = max(0, int(self.pos) - self.BUSCA)
        self.entrada = self.entrada[sobra:]
        self.pos -= sobra
        if fim and self.cauda is not None:
            saida.append(self.cauda)
        return np.concatenate(saida) if saida else np.zeros(0, dtype=np.float32)


class Voz:
    """Uma frase por vez, em fluxo. Frases curtas repetidas ("deixa eu pensar") ficam guardadas."""

    GUARDA_ATE = 90  # letras

    def __init__(self, saida: Saida, modelo, modelos: str, np):
        self.saida = saida
        self.modelo = modelo
        self.pasta = os.path.join(modelos, "pocket", "vozes")
        self.np = np
        self.estados: dict = {}
        self.guardadas: OrderedDict = OrderedDict()
        self.geracao = 0
        self.fila: deque = deque()
        self.depois: deque = deque()  # frases para deixar prontas quando sobrar tempo
        self.parar = threading.Event()
        self.sinal = threading.Condition()
        # Com a pessoa falando por cima, a síntese espera: o processador fica para ouvir.
        self.segurando = False
        threading.Thread(target=self.laco, name="pocket", daemon=True).start()

    def estado(self, voz: str):
        voz = voz if voz in VOZES else VOZES[0]
        if voz not in self.estados:
            self.estados[voz] = self.modelo.get_state_for_audio_prompt(os.path.join(self.pasta, f"{voz}.safetensors"))
        return self.estados[voz]

    def pedir(self, ident: int, texto: str, voz: str, velocidade: float) -> None:
        with self.sinal:
            self.fila.append((self.geracao, ident, texto, voz, velocidade))
            self.sinal.notify_all()

    def aquecer(self, textos: list, voz: str, velocidade: float) -> None:
        with self.sinal:
            self.depois = deque((t, voz, velocidade) for t in textos if (voz, velocidade, t) not in self.guardadas)
            self.sinal.notify_all()

    def segurar(self, ligado: bool) -> None:
        with self.sinal:
            self.segurando = ligado
            self.sinal.notify_all()

    def calar(self) -> None:
        with self.sinal:
            self.geracao += 1
            self.fila.clear()
            self.segurando = False
            self.parar.set()
            self.sinal.notify_all()

    def sintetizar(self, texto: str, voz: str, velocidade: float, parar: threading.Event):
        """Blocos de PCM de 16 bits, à medida que ficam prontos."""
        np = self.np
        ritmo = Ritmo(velocidade, np) if abs(velocidade - 1.0) > 0.01 else None

        def pcm(amostras) -> bytes:
            return (np.clip(amostras, -1.0, 1.0) * 32767).astype("<i2").tobytes()

        for bloco in self.modelo.generate_audio_stream(self.estado(voz), texto, stop=parar):
            amostras = bloco.detach().cpu().numpy().reshape(-1).astype(np.float32)
            if ritmo:
                amostras = ritmo.passar(amostras)
            if len(amostras):
                yield pcm(amostras)
        if ritmo:
            resto = ritmo.passar(np.zeros(Ritmo.JANELA + Ritmo.SALTO + Ritmo.BUSCA, dtype=np.float32), fim=True)
            if len(resto):
                yield pcm(resto)

    def guardar(self, chave: tuple, blocos: list) -> None:
        self.guardadas[chave] = blocos
        while len(self.guardadas) > 60:
            self.guardadas.popitem(last=False)

    def laco(self) -> None:
        while True:
            with self.sinal:
                while self.segurando or not (self.fila or self.depois):
                    self.sinal.wait()
                if self.fila:
                    pedido = self.fila.popleft()
                    # O pedido de uma fala que já foi calada não apaga o aviso de parar da atual.
                    self.parar = threading.Event()
                else:
                    pedido = None
                    texto, voz, velocidade = self.depois.popleft()
                    self.parar = threading.Event()
                parar = self.parar
            if pedido is None:
                try:
                    blocos = []
                    for b in self.sintetizar(texto, voz, velocidade, parar):
                        blocos.append(b)
                        if self.fila:  # chegou fala de verdade: ela passa na frente
                            parar.set()
                    if not parar.is_set():
                        self.guardar((voz, velocidade, texto), blocos)
                except Exception as erro:
                    print(f"não deu para deixar pronta a frase {texto!r}: {erro}", file=sys.stderr)
                continue
            self.falar(*pedido, parar)

    def falar(self, geracao: int, ident: int, texto: str, voz: str, velocidade: float, parar: threading.Event) -> None:
        if geracao != self.geracao:
            return
        inicio = time.perf_counter()
        chave = (voz, velocidade, texto)
        blocos, amostras = [], 0
        try:
            for b in self.guardadas.get(chave) or self.sintetizar(texto, voz, velocidade, parar):
                with self.sinal:
                    while self.segurando and geracao == self.geracao:
                        self.sinal.wait()
                if geracao != self.geracao:
                    return
                if not blocos:
                    self.saida.evento(ev="voz_inicio", id=ident, taxa=TAXA_VOZ, gasto=round(time.perf_counter() - inicio, 2))
                self.saida.audio(ident, b)
                blocos.append(b)
                amostras += len(b) // 2
        except Exception as erro:
            self.saida.evento(ev="voz_erro", id=ident, mensagem=str(erro))
            return
        if geracao != self.geracao:
            return
        if not blocos:
            self.saida.evento(ev="voz_erro", id=ident, mensagem="a voz não produziu som")
            return
        if len(texto) <= self.GUARDA_ATE and chave not in self.guardadas:
            self.guardar(chave, blocos)
        self.saida.evento(
            ev="voz_fim", id=ident, segundos=round(amostras / TAXA_VOZ, 2), gasto=round(time.perf_counter() - inicio, 2)
        )


# Modos


def servir(args) -> None:
    # O canal dos quadros é uma cópia da saída padrão; qualquer print solto de uma
    # biblioteca vai para a saída de erros e não corrompe os quadros.
    canal = os.dup(1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    saida = Saida(canal)
    entrada = os.fdopen(0, "rb", buffering=0)
    if sys.platform == "win32":
        import msvcrt

        msvcrt.setmode(0, os.O_BINARY)

    try:
        import numpy as np

        inicio = time.perf_counter()
        ter_prioridade()
        # Ouvir e falar carregam juntos: a espera é a do mais lento, não a soma. Para
        # transcrever um áudio, só o ouvir é carregado: é mais rápido e ocupa menos memória.
        with ThreadPoolExecutor(max_workers=2) as par:
            ouvir = par.submit(carregar_parakeet, args.modelos)
            falar = None if args.so_ouvir else par.submit(carregar_pocket, args.modelos)
            parakeet, pocket = ouvir.result(), falar.result() if falar else None
        transcritor = Transcritor(parakeet, ler_wav(os.path.join(AQUI, "prefixo.wav"), np), np)
        transcritor.transcrever(np.zeros(TAXA_MIC, dtype=np.float32))  # a primeira vez é a mais lenta
        ouvido = Ouvido(saida, transcritor, Detector(args.modelos), np)
        ditado = Ditado(saida, transcritor, Detector(args.modelos), np)
        voz = Voz(saida, pocket, args.modelos, np) if pocket else None
    except Exception as erro:
        saida.evento(ev="erro", mensagem=str(erro), fatal=True)
        return

    saida.evento(ev="pronto", vozes=list(VOZES), segundosCarga=round(time.perf_counter() - inicio, 1))
    carregando = False

    def preparar_voz() -> None:
        nonlocal voz, carregando
        try:
            voz = Voz(saida, carregar_pocket(args.modelos), args.modelos, np)
            saida.evento(ev="voz_pronta")
        except Exception as erro:
            saida.evento(ev="voz_falhou", mensagem=str(erro))
        finally:
            carregando = False

    while True:
        try:
            tipo = ler_exato(entrada, 1)
            tamanho = struct.unpack("<I", ler_exato(entrada, 4))[0]
            dados = ler_exato(entrada, tamanho) if tamanho else b""
        except EOFError:
            return
        try:
            if tipo == b"A":
                ouvido.alimentar(dados)
                continue
            if tipo == b"T":
                ditado.pedir(struct.unpack("<I", dados[:4])[0], dados[4:])
                continue
            if tipo != b"J":
                continue
            cmd = json.loads(dados.decode("utf-8"))
            nome = cmd.get("cmd")
            if nome == "ouvir":
                ouvido.configurar(cmd)
            elif nome == "apertar":
                ouvido.apertar(bool(cmd.get("baixo")))
            elif nome == "zerar":
                ouvido.zerar()
            elif nome == "cancelar_transcricao":
                ditado.cancelar(int(cmd["id"]))
            elif nome == "sair":
                return
            elif nome == "acordar":
                transcritor.pedir(np.zeros(TAXA_MIC, dtype=np.float32))
            elif nome == "preparar_voz":
                if voz is not None:
                    saida.evento(ev="voz_pronta")
                elif not carregando:
                    carregando = True
                    threading.Thread(target=preparar_voz, name="carregar-voz", daemon=True).start()
            elif voz is None:
                continue
            elif nome == "falar":
                voz.pedir(int(cmd["id"]), str(cmd["texto"]), str(cmd.get("voz", VOZES[0])), float(cmd.get("velocidade", 1.0)))
            elif nome == "aquecer":
                voz.aquecer([str(t) for t in cmd.get("textos", [])], str(cmd.get("voz", VOZES[0])), float(cmd.get("velocidade", 1.0)))
            elif nome == "calar":
                voz.calar()
            elif nome == "segurar":
                voz.segurar(bool(cmd.get("on")))
        except Exception as erro:
            saida.evento(ev="erro", mensagem=str(erro))


def medir(args) -> None:
    """Fala uma frase, ouve de volta e confere: é a prova de que a instalação funciona."""
    import numpy as np

    frase = "Quero abrir uma padaria pequena no meu bairro, mas tenho pouco dinheiro guardado. Por onde eu começo?"
    pocket = carregar_pocket(args.modelos)
    voz = Voz(None, pocket, args.modelos, np)  # type: ignore[arg-type]
    list(voz.sintetizar("Pronto.", VOZES[0], 1.0, threading.Event()))
    inicio = time.perf_counter()
    primeiro, blocos = 0.0, []
    for b in voz.sintetizar(frase, VOZES[0], 1.0, threading.Event()):
        primeiro = primeiro or time.perf_counter() - inicio
        blocos.append(b)
    gasto = time.perf_counter() - inicio
    audio = np.frombuffer(b"".join(blocos), dtype="<i2").astype(np.float32) / 32768.0
    n = int(len(audio) * TAXA_MIC / TAXA_VOZ)
    audio16 = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    transcritor = Transcritor(carregar_parakeet(args.modelos), ler_wav(os.path.join(AQUI, "prefixo.wav"), np), np)
    transcritor.transcrever(np.zeros(TAXA_MIC, dtype=np.float32))
    ouvido = transcritor.transcrever(audio16)
    relatorio = {
        "falar": {"primeiroSom": round(primeiro, 2), "fator": round(gasto / (len(audio) / TAXA_VOZ), 2)},
        "ouvir": {"segundos": ouvido["segundos"], "texto": ouvido["texto"], "acertou": normalizar(ouvido["texto"]) == normalizar(frase)},
    }
    print(json.dumps(relatorio, ensure_ascii=False), flush=True)


def main() -> None:
    partes = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    partes.add_argument("--modelos", required=True)
    partes.add_argument("--so-ouvir", action="store_true")
    partes.add_argument("--preparar", action="store_true")
    partes.add_argument("--medir", action="store_true")
    args = partes.parse_args()
    if args.preparar:
        preparar_parakeet(args.modelos)
    elif args.medir:
        medir(args)
    else:
        servir(args)


if __name__ == "__main__":
    main()
