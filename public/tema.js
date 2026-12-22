// Aplica o tema antes da primeira pintura, para a tela não piscar.
// Fica num arquivo porque a política de segurança não aceita script embutido na página.
;(function () {
  var claro = window.matchMedia('(prefers-color-scheme: light)')
  function aplicar() {
    var preferencia = 'escuro'
    try {
      preferencia = localStorage.getItem('jarvis-tema') || 'escuro'
    } catch (e) {}
    var tema = preferencia === 'sistema' ? (claro.matches ? 'claro' : 'escuro') : preferencia === 'claro' ? 'claro' : 'escuro'
    document.documentElement.setAttribute('data-tema', tema)
  }
  aplicar()
  claro.addEventListener('change', aplicar)
  window.addEventListener('storage', aplicar)
  window.jarvisAplicarTema = aplicar
})()
