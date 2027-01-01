/*
 * Punkte unter dem Geraete-Slider der Referenzliste (nur unter 576 Pixeln
 * sichtbar, siehe devices.css). Sie zeigen, wie viele Formate es gibt und
 * welches gerade zu sehen ist.
 *
 * Die Punkte stehen hinter dem Link zur Grossansicht, nicht darin: der Slider
 * selbst liegt im Link. Nach dem Nachladen der Liste meldet filter.js
 * "references:updated", dann bekommen die neuen Slider ihre Punkte.
 */
(function () {
    'use strict';

    function punkteSetzen(slider, punkte) {
        var weite = slider.scrollWidth - slider.clientWidth;
        var index = weite > 0 ? Math.round(slider.scrollLeft / weite * (punkte.length - 1)) : 0;
        punkte.forEach(function (punkt, i) {
            punkt.classList.toggle('is-active', i === index);
        });
    }

    function einrichten(bereich) {
        bereich.querySelectorAll('.device-showcase:not(.device-showcase--solo)').forEach(function (slider) {
            if (slider.dataset.showcaseBereit) {
                return;
            }
            slider.dataset.showcaseBereit = '1';

            var geraete = slider.querySelectorAll('.device-showcase__screen');
            if (geraete.length < 2) {
                return;
            }
            var leiste = document.createElement('div');
            leiste.className = 'device-showcase__dots';
            leiste.setAttribute('aria-hidden', 'true');
            var punkte = [];
            geraete.forEach(function () {
                var punkt = document.createElement('span');
                leiste.appendChild(punkt);
                punkte.push(punkt);
            });
            var anker = slider.closest('a') || slider;
            anker.insertAdjacentElement('afterend', leiste);

            var geplant = false;
            slider.addEventListener('scroll', function () {
                if (geplant) {
                    return;
                }
                geplant = true;
                window.requestAnimationFrame(function () {
                    geplant = false;
                    punkteSetzen(slider, punkte);
                });
            }, { passive: true });
            punkteSetzen(slider, punkte);
        });
    }

    function start() {
        einrichten(document);
        document.addEventListener('references:updated', function (ereignis) {
            einrichten(ereignis.target);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
