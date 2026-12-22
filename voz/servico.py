"""Serviço de voz do JARVIS: ouve e fala, só neste computador.

Ouvir: o Silero (detector de fala) acompanha o microfone em pedaços de 32 ms e o
Whisper transcreve cada fala inteira. Falar: o Kokoro transforma cada frase em
áudio. Os modelos ficam na pasta modelos/ e nada sai do computador.

Conversa com o servidor do app pela entrada e saída padrão, em quadros de
1 byte de tipo, 4 bytes de tamanho (little-endian) e o conteúdo:
  J  JSON: comandos (servidor -> serviço) e eventos (serviço -> servidor)
  A  áudio do microfone: PCM 16 bits, 16 kHz, mono
  P  áudio da voz: 4 bytes com o número da frase + PCM 16 bits, 24 kHz, mono

Outros modos, para o instalador:
  --baixar NOME   baixa um modelo do Whisper para modelos/whisper-NOME
  --medir         mede a velocidade da voz e do reconhecimento neste computador
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import struct
import sys
import threading
import time
import unicodedata
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor

# Nada de rede depois de instalado: os modelos são lidos da pasta local.
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

TAXA_MIC = 16_000
PEDACO = 512  # amostras por decisão do detector (32 ms a 16 kHz)
PEDACO_MS = PEDACO * 1000 // TAXA_MIC
VOZES = ("pf_dora", "pm_alex", "pm_santa")
STT_PRECISAO = ("large-v3-turbo", "small", "base")  # do mais preciso ao mais leve

# Frases que o Whisper inventa em silêncio ou ruído (vêm de legendas de vídeo).
ALUCINACOES = {
    "legendas pela comunidade amaraorg",
    "obrigado por assistir",
    "obrigada por assistir",
    "obrigado por assistir ao video",
    "inscrevase no canal",
    "se inscreva no canal",
    "deixe seu like",
    "tchau tchau",
    "tchau",
    "e ai",
    "musica",
    "aplausos",
    "risos",
    "legenda adriana zanotto",
    "subtitles by the amaraorg community",
    "obrigado",
    "ok",
}
CONECTORES = (
    "e", "mas", "porque", "porquê", "então", "entao", "tipo", "que", "ou", "pra", "para",
    "com", "de", "do", "da", "no", "na", "em", "um", "uma", "o", "a", "se", "quando",
    "como", "só", "so", "aí", "ai", "assim", "mais", "também", "tambem",
)


def normalizar(texto: str) -> str:
    sem_acento = "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]", "", sem_acento.lower()).strip()


def termina_aberta(texto: str) -> bool:
    """A fala parece incompleta: termina em vírgula ou numa palavra de ligação."""
    t = texto.strip()
    if not t:
        return False
    if t.endswith((",", "-", "...", "…")):
        return True
    if t.endswith((".", "?", "!")):
        # O Whisper põe ponto em quase tudo; a palavra antes do ponto decide.
        t = t[:-1]
    palavras = t.lower().split()
    return bool(palavras) and palavras[-1].strip(",;:") in CONECTORES


def e_alucinacao(texto: str, contexto: str | None) -> bool:
    n = normalizar(texto)
    if not n or len(n) < 2:
        return True
    if n in ALUCINACOES or "amaraorg" in n or "legendas pela comunidade" in n:
        return True
    if contexto and len(n) > 12 and n in normalizar(contexto):
        return True  # repetiu o contexto que recebeu, em vez de ouvir
    return False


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


# Pronúncia: o espeak-ng não abre arquivos em pastas com acento no Windows


def dados_espeak() -> str:
    import espeakng_loader

    origem = espeakng_loader.get_data_path()
    if origem.isascii():
        return origem
    for base in (os.environ.get("PROGRAMDATA"), os.environ.get("PUBLIC")):
        if not base or not base.isascii():
            continue
        destino = os.path.join(base, "JARVIS", "espeak-ng-data")
        marca = os.path.join(destino, ".origem")
        assinatura = f"{origem}|{os.path.getsize(os.path.join(origem, 'phondata'))}"
        try:
            with open(marca, encoding="utf-8") as f:
                if f.read() == assinatura:
                    return destino
        except OSError:
            pass
        try:
            shutil.rmtree(destino, ignore_errors=True)
            shutil.copytree(origem, destino)
            with open(marca, "w", encoding="utf-8") as f:
                f.write(assinatura)
            return destino
        except OSError:
            continue
    raise RuntimeError("Não achei uma pasta sem acentos para os dados de pronúncia.")


# Dispositivo: placa NVIDIA quando existe, senão o processador


def preparar_cuda() -> None:
    """No Windows, as bibliotecas CUDA instaladas pelo pip ficam fora do PATH."""
    if sys.platform != "win32":
        return
    base = os.path.join(sys.prefix, "Lib", "site-packages", "nvidia")
    for sub in ("cublas", "cudnn", "cuda_runtime", "cuda_nvrtc"):
        pasta = os.path.join(base, sub, "bin")
        if os.path.isdir(pasta):
            os.add_dll_directory(pasta)
            os.environ["PATH"] = pasta + os.pathsep + os.environ.get("PATH", "")


def escolher_dispositivo(pedido: str) -> str:
    if pedido in ("cpu", "cuda"):
        return pedido
    try:
        import ctranslate2

        return "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    except Exception:
        return "cpu"


def carregar_whisper(modelos: str, nome: str, dispositivo: str):
    from faster_whisper import WhisperModel

    caminho = os.path.join(modelos, f"whisper-{nome}")
    if not os.path.isfile(os.path.join(caminho, "model.bin")):
        raise RuntimeError(f"O modelo de reconhecimento {nome} não está baixado.")
    if dispositivo == "cuda":
        try:
            return WhisperModel(caminho, device="cuda", compute_type="float16"), "cuda"
        except Exception as erro:  # sem as bibliotecas CUDA: cai para o processador
            print(f"placa de vídeo indisponível para o reconhecimento: {erro}", file=sys.stderr)
    fios = max(2, (os.cpu_count() or 4) // 2)
    return WhisperModel(caminho, device="cpu", compute_type="int8", cpu_threads=fios), "cpu"


def carregar_kokoro(modelos: str):
    from kokoro_onnx import EspeakConfig, Kokoro

    return Kokoro(
        os.path.join(modelos, "kokoro-v1.0.onnx"),
        os.path.join(modelos, "voices-v1.0.bin"),
        espeak_config=EspeakConfig(data_path=dados_espeak()),
    )


# Ouvir


class Detector:
    """Silero em fluxo: a probabilidade de fala a cada 512 amostras (32 ms)."""

    CONTEXTO = 64

    def __init__(self):
        import numpy as np
        import onnxruntime
        from faster_whisper.utils import get_assets_path

        self.np = np
        opcoes = onnxruntime.SessionOptions()
        opcoes.inter_op_num_threads = 1
        opcoes.intra_op_num_threads = 1
        opcoes.log_severity_level = 4
        self.sessao = onnxruntime.InferenceSession(
            os.path.join(get_assets_path(), "silero_vad_v6.onnx"),
            providers=["CPUExecutionProvider"],
            sess_options=opcoes,
        )
        self.zerar()

    def zerar(self) -> None:
        np = self.np
        self.h = np.zeros((1, 1, 128), dtype=np.float32)
        self.c = np.zeros((1, 1, 128), dtype=np.float32)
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
            prob, self.h, self.c = self.sessao.run(None, {"input": entrada, "h": self.h, "c": self.c})
            self.contexto = pedaco[-self.CONTEXTO :]
            saida.append((pedaco, float(np.asarray(prob).reshape(-1)[0])))
        return saida


class Transcritor:
    def __init__(self, modelo, dispositivo: str):
        self.modelo = modelo
        self.dispositivo = dispositivo
        self.fila = ThreadPoolExecutor(max_workers=1, thread_name_prefix="whisper")
        self.ultimo_tempo = None

    def pedir(self, audio, contexto: str | None) -> Future:
        return self.fila.submit(self.transcrever, audio, contexto)

    def transcrever(self, audio, contexto: str | None) -> dict:
        inicio = time.perf_counter()
        segmentos, _ = self.modelo.transcribe(
            audio,
            language="pt",
            task="transcribe",
            beam_size=5,
            temperature=(0.0, 0.2, 0.4),
            initial_prompt=contexto or None,
            condition_on_previous_text=False,
            without_timestamps=True,
            vad_filter=False,
            no_speech_threshold=0.6,
            log_prob_threshold=-1.0,
            compression_ratio_threshold=2.4,
        )
        partes = []
        for s in segmentos:
            if s.no_speech_prob > 0.6 and s.avg_logprob < -0.8:
                continue  # parece silêncio ou ruído
            if s.compression_ratio > 2.4:
                continue  # repetição em laço, típica de alucinação
            partes.append(s.text.strip())
        texto = re.sub(r"\s+", " ", " ".join(partes)).strip()
        gasto = time.perf_counter() - inicio
        self.ultimo_tempo = gasto
        return {"texto": texto, "segundos": round(gasto, 2)}


class Ouvido:
    """Decide quando a pessoa começou e terminou de falar, e entrega o texto."""

    LIMIAR = 0.5
    LIMIAR_DURANTE_VOZ = 0.75  # com o assistente falando, só fala clara interrompe
    SILENCIO = 0.35
    INICIO = 3  # pedaços seguidos para começar (96 ms)
    INICIO_DURANTE_VOZ = 12  # cerca de 0,4 s
    PRE_MS = 400  # áudio guardado de antes do início, para não cortar a primeira sílaba
    MIN_FALA_MS = 250
    PALPITE_MS = 320  # começa a transcrever nesta pausa, antes de ter certeza do fim
    FIM_MS = 800
    FIM_ABERTA_MS = 2000  # fala que terminou em "e", "mas", vírgula: espera mais
    MAX_FALA_S = 45

    def __init__(self, saida: Saida, transcritor: Transcritor, np):
        self.saida = saida
        self.transcritor = transcritor
        self.np = np
        self.detector = Detector()
        self.modo = "maos-livres"
        self.mudo = False
        self.assistente_falando = False
        self.apertado = False
        self.contexto: str | None = None
        self.parciais = False
        # Falas já encerradas esperando o texto, na ordem em que foram ditas.
        self.pendentes: deque = deque()
        self.zerar()

    def zerar(self) -> None:
        """Recomeça a fala atual; as falas que já estão sendo transcritas seguem."""
        self.estado = "silencio"
        self.pre: deque = deque(maxlen=max(1, self.PRE_MS // PEDACO_MS))
        self.fala: list = []
        self.seguidos = 0
        self.silencio_ms = 0
        self.fala_ms = 0
        self.palpite: Future | None = None
        self.aberta = False
        self.parcial: Future | None = None
        self.ultimo_parcial = 0.0

    # Comandos

    def configurar(self, cmd: dict) -> None:
        if "contexto" in cmd:
            self.contexto = (cmd.get("contexto") or "")[-600:] or None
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
                self.fala = list(self.pre)
                self.fala_ms = self.seguidos * PEDACO_MS
                self.silencio_ms = 0
                self.saida.evento(ev="fala_inicio", durante_voz=self.assistente_falando)
            return

        self.fala.append(pedaco)
        if prob >= self.SILENCIO:
            self.fala_ms += PEDACO_MS
            if self.silencio_ms:
                # Voltou a falar: o palpite e a espera longa não valem mais.
                self.silencio_ms = 0
                self.palpite = None
                self.aberta = False
            self.talvez_parcial()
        else:
            self.silencio_ms += PEDACO_MS

        if len(self.fala) * PEDACO_MS >= self.MAX_FALA_S * 1000:
            self.finalizar()
            return
        if self.silencio_ms >= self.PALPITE_MS and self.palpite is None and self.fala_ms >= self.MIN_FALA_MS:
            self.palpite = self.transcritor.pedir(self.audio(), self.contexto)
            self.saida.evento(ev="fala_pausa")
        limite = self.FIM_ABERTA_MS if self.aberta else self.FIM_MS
        if self.silencio_ms < limite:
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
        if not self.aberta and termina_aberta(self.texto_de(self.palpite)):
            self.aberta = True
            self.saida.evento(ev="fala_aberta")
            return
        self.finalizar(self.palpite)

    def talvez_parcial(self) -> None:
        if not self.parciais or self.palpite is not None:
            return
        agora = time.monotonic()
        if agora - self.ultimo_parcial < 1.0 or (self.parcial and not self.parcial.done()):
            return
        self.ultimo_parcial = agora
        futuro = self.transcritor.pedir(self.audio(), self.contexto)
        self.parcial = futuro

        def mostrar(f: Future) -> None:
            if f is self.parcial and self.estado == "fala":
                texto = self.texto_de(f)
                if texto and not e_alucinacao(texto, self.contexto):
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
        futuro = pronto or self.transcritor.pedir(self.audio(), self.contexto)
        duracao = round(len(self.fala) * PEDACO_MS / 1000, 1)
        self.pendentes.append((futuro, duracao, self.contexto))
        self.saida.evento(ev="fala_fim", segundosFala=duracao)
        self.zerar()

    def checar_final(self) -> None:
        while self.pendentes and self.pendentes[0][0].done():
            futuro, duracao, contexto = self.pendentes.popleft()
            try:
                resultado = futuro.result()
            except Exception as erro:
                self.saida.evento(ev="erro", mensagem=f"Falha ao transcrever: {erro}")
                continue
            texto = resultado["texto"]
            if e_alucinacao(texto, contexto):
                self.saida.evento(ev="descartado", motivo="ruido", texto=texto)
                continue
            self.saida.evento(ev="final", texto=texto, segundosFala=duracao, segundosTranscricao=resultado["segundos"])


# Falar


class Voz:
    def __init__(self, saida: Saida, kokoro, np):
        self.saida = saida
        self.kokoro = kokoro
        self.np = np
        self.geracao = 0
        self.fila: deque = deque()
        self.sinal = threading.Condition()
        # Com a pessoa falando por cima, a síntese espera: o processador fica para ouvir.
        self.segurando = False
        threading.Thread(target=self.laco, name="kokoro", daemon=True).start()

    def pedir(self, ident: int, texto: str, voz: str, velocidade: float) -> None:
        with self.sinal:
            self.fila.append((self.geracao, ident, texto, voz if voz in VOZES else VOZES[0], velocidade))
            self.sinal.notify()

    def segurar(self, ligado: bool) -> None:
        with self.sinal:
            self.segurando = ligado
            self.sinal.notify_all()

    def calar(self) -> None:
        with self.sinal:
            self.geracao += 1
            self.fila.clear()
            self.segurando = False
            self.sinal.notify_all()

    def laco(self) -> None:
        np = self.np
        while True:
            with self.sinal:
                while not self.fila or self.segurando:
                    self.sinal.wait()
                geracao, ident, texto, voz, velocidade = self.fila.popleft()
            if geracao != self.geracao:
                continue
            inicio = time.perf_counter()
            try:
                audio, taxa = self.kokoro.create(texto, voice=voz, speed=velocidade, lang="pt-br")
            except Exception as erro:
                self.saida.evento(ev="voz_erro", id=ident, mensagem=str(erro))
                continue
            if geracao != self.geracao:
                continue
            pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2").tobytes()
            self.saida.evento(
                ev="voz_inicio",
                id=ident,
                taxa=taxa,
                segundos=round(len(audio) / taxa, 2),
                gasto=round(time.perf_counter() - inicio, 2),
            )
            self.saida.audio(ident, pcm)
            self.saida.evento(ev="voz_fim", id=ident)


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
        preparar_cuda()
        dispositivo = escolher_dispositivo(args.dispositivo)
        whisper, dispositivo = carregar_whisper(args.modelos, args.stt, dispositivo)
        kokoro = carregar_kokoro(args.modelos)
        transcritor = Transcritor(whisper, dispositivo)
        # Aquece os dois: a primeira chamada de cada um é bem mais lenta.
        kokoro.create("Pronto.", voice=VOZES[0], lang="pt-br")
        aquecimento = transcritor.transcrever(np.zeros(TAXA_MIC, dtype=np.float32), None)["segundos"]
        ouvido = Ouvido(saida, transcritor, np)
        ouvido.parciais = aquecimento < 0.6
        voz = Voz(saida, kokoro, np)
    except Exception as erro:
        saida.evento(ev="erro", mensagem=str(erro), fatal=True)
        return

    saida.evento(
        ev="pronto",
        stt=args.stt,
        dispositivo=dispositivo,
        vozes=list(VOZES),
        parciais=ouvido.parciais,
        segundosCarga=round(time.perf_counter() - inicio, 1),
        segundosTranscricaoVazia=aquecimento,
    )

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
            elif nome == "falar":
                voz.pedir(int(cmd["id"]), str(cmd["texto"]), str(cmd.get("voz", VOZES[0])), float(cmd.get("velocidade", 1.0)))
            elif nome == "calar":
                voz.calar()
            elif nome == "segurar":
                voz.segurar(bool(cmd.get("on")))
            elif nome == "sair":
                return
        except Exception as erro:
            saida.evento(ev="erro", mensagem=str(erro))


def baixar(args) -> None:
    from faster_whisper.utils import download_model

    destino = os.path.join(args.modelos, f"whisper-{args.baixar}")
    download_model(args.baixar, output_dir=destino)
    print(json.dumps({"ok": True, "pasta": destino}, ensure_ascii=False), flush=True)


def medir(args) -> None:
    """Fala uma frase com o Kokoro e transcreve com cada Whisper baixado."""
    import numpy as np

    preparar_cuda()
    dispositivo = escolher_dispositivo(args.dispositivo)
    kokoro = carregar_kokoro(args.modelos)
    frase = "Quero abrir uma padaria pequena no meu bairro, mas tenho pouco dinheiro guardado. Por onde eu começo?"
    kokoro.create("Pronto.", voice=VOZES[0], lang="pt-br")
    inicio = time.perf_counter()
    audio, taxa = kokoro.create(frase, voice=VOZES[0], lang="pt-br")
    gasto = time.perf_counter() - inicio
    relatorio = {"voz": {"fator": round(gasto / (len(audio) / taxa), 2)}, "stt": []}
    n = int(len(audio) * TAXA_MIC / taxa)
    audio16 = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    for nome in STT_PRECISAO:
        if not os.path.isfile(os.path.join(args.modelos, f"whisper-{nome}", "model.bin")):
            continue
        modelo, onde = carregar_whisper(args.modelos, nome, dispositivo)
        transcritor = Transcritor(modelo, onde)
        transcritor.transcrever(audio16[: TAXA_MIC // 2], None)
        resultado = transcritor.transcrever(audio16, None)
        acerto = normalizar(resultado["texto"]) == normalizar(frase)
        relatorio["stt"].append({"modelo": nome, "dispositivo": onde, "segundos": resultado["segundos"], "texto": resultado["texto"], "acertou": acerto})
        del modelo, transcritor
    print(json.dumps(relatorio, ensure_ascii=False), flush=True)


def main() -> None:
    partes = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    partes.add_argument("--modelos", required=True)
    partes.add_argument("--stt", default="small", choices=STT_PRECISAO)
    partes.add_argument("--dispositivo", default="auto", choices=("auto", "cpu", "cuda"))
    partes.add_argument("--baixar", choices=STT_PRECISAO)
    partes.add_argument("--medir", action="store_true")
    args = partes.parse_args()
    if args.baixar:
        baixar(args)
    elif args.medir:
        medir(args)
    else:
        servir(args)


if __name__ == "__main__":
    main()
