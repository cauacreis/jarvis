# Os reconhecedores de mão

Três modelos prontos, usados sem mudança. Quem os roda é o motor de IA que já vem no Windows (`Windows.AI.MachineLearning`), dentro do programa do relógio (`windows/HandReader.cs`), só no processador. A imagem da câmera não sai da memória dele.

| Arquivo | O que faz | De onde veio | SHA-256 |
|---|---|---|---|
| `hand_detector.onnx` | Acha as mãos na imagem | [ai-forever/dynamic_gestures](https://github.com/ai-forever/dynamic_gestures), versão `557a836b` | `a8ef73d466b61a8e8677be9c47008b217a11d1b265d95e36bf2521ff93329af6` |
| `crops_classifier.onnx` | Diz que gesto a mão faz | o mesmo | `12a02344f63a7c4f2a2ca90f8740ca10a08c17b683b5585d73c3e88323056762` |
| `handpose_estimation_mediapipe_2023feb.onnx` | Acha 21 pontos da mão, para conferir o gesto e contar dedos | [opencv/handpose_estimation_mediapipe](https://huggingface.co/opencv/handpose_estimation_mediapipe), versão `4b2a0b44` | `db0898ae717b76b075d9bf563af315b29562e11f8df5027a1ef07b02bef6d81c` |

Os três são Apache 2.0 (`LICENSE.txt`). Os dois primeiros foram treinados com o [HaGRID](https://github.com/hukenovs/hagrid); o último é o MediaPipe Hands, do Google, convertido pelo OpenCV.
