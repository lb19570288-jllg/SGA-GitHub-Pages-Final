/* Contacto: envío a la misma base de datos, sin servicios externos. */
(function () {
  'use strict';
  const formulario = document.getElementById('participation');
  if (!formulario || document.body.dataset.page !== 'contacto') return;
  const estado = document.getElementById('formstatus');
  window.SGAForms.preparar(formulario, estado).catch(err => window.SGAForms.estado(estado, err.message, 'error'));
  formulario.addEventListener('submit', function (evento) {
    evento.preventDefault();
    window.SGAForms.enviar(formulario, estado);
  });
}());
