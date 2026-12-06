const params = new URLSearchParams(location.search);
const experimental = params.get('renderer') === 'webgpu';
if (experimental) document.body.classList.add('webgpu-preview');
const moduleUrl = experimental ? '/js/webgpu_preview.js?v=1.0' : '/renderer.js?v=9.1';
import(moduleUrl).catch(error => {
  console.error('[CUANDA] Falha ao iniciar renderer:', error);
  const message = document.createElement('div');
  if (experimental) message.id = 'webgpu-ui';
  message.style.cssText = 'position:fixed;top:1em;left:1em;z-index:9999;background:#35171a;color:white;padding:1em;max-width:90vw';
  message.textContent = 'Falha ao iniciar o renderer: ' + String(error.message || error);
  const link = document.createElement('a'); link.href = '/'; link.textContent = ' Voltar ao jogo WebGL2'; link.style.color = '#aee5ff';
  message.appendChild(link); document.body.appendChild(message);
});
