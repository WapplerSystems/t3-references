/*
 * Filterleiste der Referenzliste.
 *
 * Ohne dieses Skript ist das Formular ein gewoehnliches GET-Formular: auswaehlen,
 * "Suchen" druecken, Seite neu laden. Mit dem Skript loest schon die Auswahl
 * selbst aus, und nachgeladen wird nur der Ergebnisbereich unter der Leiste -
 * der Fokus bleibt damit im gerade bedienten Auswahlfeld, und die Seite springt
 * nicht an den Anfang.
 *
 * Geholt wird ueber einen eigenen Ausgabetyp, der allein das Listen-Element
 * rendert. Das sind ein paar Kilobyte statt der ganzen Seite mit Kopf, Menue und
 * Fuss.
 *
 * Der Filterstand steht hinter dem Doppelkreuz:
 *
 *     /referenzen#kategorien=10,19&seite=2
 *
 * Damit laesst sich eine Auswahl verschicken und als Lesezeichen ablegen, und
 * Zurueck und Vor kommen von selbst - jede Aenderung am Adresszusatz ist ein
 * eigener Schritt im Verlauf. Wer eine solche Adresse ohne JavaScript oeffnet,
 * sieht die ungefilterte Liste; der Adresszusatz erreicht den Server nun einmal
 * nicht.
 *
 * Geht das Nachladen schief, uebernimmt ein gewoehnlicher Seitenwechsel mit
 * Abfrageparametern - lieber ein Neuladen als eine Liste, die nicht zur Auswahl
 * passt.
 */
(function () {
    'use strict';

    var LAUFEND = 'reference__results--busy';
    var SCHLUESSEL_KATEGORIEN = 'kategorien';
    var SCHLUESSEL_SEITE = 'seite';

    var lichtkasten = null;

    /**
     * Unterkante aller Leisten, die oben am Fenster kleben (fixierter oder
     * mitlaufender Seitenkopf). Gemessen wird beim Scrollen selbst, weil sich
     * solche Koepfe beim Scrollen oft verkleinern.
     */
    function kopfHoehe() {
        var unterkante = 0;
        document.querySelectorAll('header, .sticky-top, .fixed-top').forEach(function (leiste) {
            var lage = window.getComputedStyle(leiste).position;
            if (lage !== 'fixed' && lage !== 'sticky') {
                return;
            }
            var rahmen = leiste.getBoundingClientRect();
            if (rahmen.top <= 0 && rahmen.bottom > unterkante) {
                unterkante = rahmen.bottom;
            }
        });
        return unterkante;
    }

    /**
     * Nach dem Blaettern stuende man sonst am Fuss der neuen Seite, dort wo
     * vorher der Pager war. Wir scrollen an den Anfang des Referenzblocks -
     * aber nur, wenn der nicht ohnehin zu sehen ist.
     */
    function anDenAnfang(ziel) {
        var abstand = kopfHoehe() + 16;
        var oben = ziel.getBoundingClientRect().top;
        if (oben >= abstand && oben < window.innerHeight / 3) {
            return;
        }
        var ruhig = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({
            top: Math.max(0, window.pageYOffset + oben - abstand),
            behavior: ruhig ? 'auto' : 'smooth'
        });
    }

    /**
     * Die Geraetevorschauen oeffnen sich in GLightbox. Das Sitepaket bindet die
     * Bibliothek einmal beim Laden an die damals vorhandenen Verweise - nach dem
     * Austausch der Liste sind das nicht mehr dieselben. Ohne das hier springt
     * ein Klick nur an den Anker, und der Anker wiederum raeumt den Filterstand
     * aus dem Adresszusatz.
     */
    function lichtkastenNeuBinden() {
        if (typeof GLightbox !== 'function') {
            return;
        }
        var einstellungen = {};
        var block = document.getElementById('t3b-lightbox-config');
        if (block) {
            try {
                einstellungen = JSON.parse(block.textContent || '{}');
            } catch (e) {
                // Kaputte Einstellungen sind kein Grund, die Vorschau ganz
                // aufzugeben - dann eben mit den Vorgaben.
            }
        }
        if (lichtkasten && typeof lichtkasten.destroy === 'function') {
            lichtkasten.destroy();
        }
        lichtkasten = GLightbox(einstellungen);
    }

    function einrichten(formular) {
        if (formular.dataset.referenceFilterBereit) {
            return;
        }
        formular.dataset.referenceFilterBereit = '1';

        var ergebnisse = document.getElementById(formular.dataset.referenceResults);
        if (!ergebnisse) {
            return;
        }

        var ausgabetyp = formular.dataset.referenceType;
        var elementUid = formular.dataset.referenceCe;
        var laufend = null;

        // uid -> [Gruppe, Titel] fuer alle Kategorien, auch die gerade nicht
        // waehlbaren (siehe feldernZuweisen).
        var kategorien = {};
        try {
            kategorien = JSON.parse(formular.dataset.referenceCategories || '{}');
        } catch (e) {
            kategorien = {};
        }

        var reiter = document.querySelector('[data-reference-filter-toggle="' + elementUid + '"]');
        var zaehler = reiter ? reiter.querySelector('[data-reference-filter-count]') : null;
        var panel = document.getElementById('reference-filter-' + elementUid);
        var anzeigen = panel ? panel.querySelector('[data-reference-show]') : null;
        var geaendertImPanel = false;

        // Der Knopf bleibt im Markup, damit er ohne JavaScript da ist; hier
        // uebernimmt die Auswahl selbst.
        var knopf = formular.querySelector('[data-reference-submit]');
        if (knopf) {
            knopf.hidden = true;
        }

        function felder() {
            return Array.prototype.slice.call(formular.querySelectorAll('select[name*="[categories]"]'));
        }

        /** Zu welcher Gruppe gehoert ein Auswahlfeld (die Zahl im Feldnamen). */
        function gruppeVon(feld) {
            var treffer = feld.name.match(/\[categories\]\[(\d+)\]/);
            return treffer ? treffer[1] : null;
        }

        // --- Stand: {kategorien: ['10','19'], seite: 2} ----------------------

        function standAusFeldern() {
            var gewaehlt = [];
            felder().forEach(function (feld) {
                if (feld.value) {
                    gewaehlt.push(feld.value);
                }
            });
            return { kategorien: gewaehlt, seite: 1 };
        }

        function standAusHash() {
            var roh = window.location.hash.replace(/^#/, '');
            if (!roh) {
                return null;
            }
            var teile = new URLSearchParams(roh);
            if (!teile.has(SCHLUESSEL_KATEGORIEN) && !teile.has(SCHLUESSEL_SEITE)) {
                return null;
            }
            var kategorien = (teile.get(SCHLUESSEL_KATEGORIEN) || '')
                .split(',')
                .map(function (w) { return w.trim(); })
                .filter(function (w) { return /^\d+$/.test(w); });
            return { kategorien: kategorien, seite: parseInt(teile.get(SCHLUESSEL_SEITE), 10) || 1 };
        }

        function alsHash(stand) {
            var teile = [];
            if (stand.kategorien.length) {
                teile.push(SCHLUESSEL_KATEGORIEN + '=' + stand.kategorien.join(','));
            }
            if (stand.seite > 1) {
                teile.push(SCHLUESSEL_SEITE + '=' + stand.seite);
            }
            return teile.length ? '#' + teile.join('&') : '';
        }

        /**
         * Setzt die Auswahlfelder auf den Stand; unbekannte Werte fallen weg.
         *
         * Die Felder bieten nur an, was zur aktuellen Auswahl passt. Ein
         * Stand aus dem Verlauf oder einer geteilten Adresse kann deshalb eine
         * Kategorie enthalten, die im Feld gerade fehlt - dann wird sie ueber
         * die Gesamtliste dem richtigen Feld zugeordnet und vorlaeufig
         * eingefuegt. Das Nachladen danach bringt die passenden Optionen.
         */
        function feldernZuweisen(stand) {
            var uebrig = stand.kategorien.slice();
            felder().forEach(function (feld) {
                var gruppe = gruppeVon(feld);
                var passend = uebrig.find(function (uid) {
                    return feld.querySelector('option[value="' + uid + '"]')
                        || (kategorien[uid] && String(kategorien[uid][0]) === gruppe);
                });
                if (passend && !feld.querySelector('option[value="' + passend + '"]')) {
                    feld.add(new Option(kategorien[passend][1], passend));
                    feld.closest('.reference-filter-field').classList.remove('d-none');
                }
                feld.value = passend || '';
                if (passend) {
                    uebrig.splice(uebrig.indexOf(passend), 1);
                }
            });
            zaehlerAktualisieren();
        }

        /** Optionen und sichtbare Felder aus der nachgeladenen Leiste uebernehmen. */
        function optionenAbgleichen(geholt) {
            var neueLeiste = geholt.querySelector('form[data-reference-filter="form"]');
            if (!neueLeiste) {
                return;
            }
            felder().forEach(function (feld) {
                var neu = neueLeiste.querySelector('select[name="' + feld.name + '"]');
                if (!neu) {
                    return;
                }
                if (neu.innerHTML !== feld.innerHTML) {
                    var wert = feld.value;
                    feld.innerHTML = neu.innerHTML;
                    feld.value = wert;
                }
                var leer = neu.closest('.reference-filter-field').classList.contains('d-none');
                feld.closest('.reference-filter-field').classList.toggle('d-none', leer);
            });
        }

        function zaehlerAktualisieren() {
            if (!zaehler) {
                return;
            }
            var anzahl = felder().filter(function (feld) { return feld.value; }).length;
            var land = formular.querySelector('select[name$="[country]"]');
            if (land && land.value) {
                anzahl++;
            }
            zaehler.textContent = anzahl;
            zaehler.hidden = anzahl === 0;
        }

        function trefferAnzeigen() {
            if (!anzeigen) {
                return;
            }
            var anzahl = parseInt(ergebnisse.getAttribute('data-reference-total'), 10);
            if (isNaN(anzahl)) {
                return;
            }
            var vorlage = anzahl === 1 ? anzeigen.dataset.labelOne : anzeigen.dataset.labelMany;
            anzeigen.textContent = vorlage.replace('%d', anzahl);
        }

        /** Adresse des Ausschnitts zum aktuellen Stand der Felder. */
        function ausschnittAdresse(stand) {
            var adresse = new URL(window.location.pathname, window.location.href);
            adresse.searchParams.set('type', ausgabetyp);
            adresse.searchParams.set('tx_references_ce', elementUid);
            felder().forEach(function (feld) {
                if (feld.value) {
                    adresse.searchParams.set('tx_references_list[categories][' + gruppeVon(feld) + ']', feld.value);
                }
            });
            var land = formular.querySelector('select[name$="[country]"]');
            if (land && land.value) {
                adresse.searchParams.set('tx_references_list[country]', land.value);
            }
            if (stand.seite > 1) {
                adresse.searchParams.set('tx_references_list[currentPage]', stand.seite);
            }
            return adresse.toString();
        }

        /** Dieselbe Auswahl als gewoehnliche Seitenadresse - fuer den Rueckfall. */
        function seitenAdresse(stand) {
            var adresse = new URL(ausschnittAdresse(stand));
            adresse.searchParams.delete('type');
            adresse.searchParams.delete('tx_references_ce');
            return adresse.toString();
        }

        // --- Nachladen -------------------------------------------------------

        function laden(stand) {
            if (laufend) {
                laufend.abort();
            }
            var dieser = new AbortController();
            laufend = dieser;
            ergebnisse.classList.add(LAUFEND);
            ergebnisse.setAttribute('aria-busy', 'true');

            fetch(ausschnittAdresse(stand), {
                signal: dieser.signal,
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'fetch' }
            })
                .then(function (antwort) {
                    if (!antwort.ok) {
                        throw new Error('HTTP ' + antwort.status);
                    }
                    return antwort.text();
                })
                .then(function (text) {
                    var geholt = new DOMParser().parseFromString(text, 'text/html');
                    var neu = geholt.getElementById(ergebnisse.id);
                    if (!neu) {
                        throw new Error('Ergebnisbereich nicht in der Antwort');
                    }
                    ergebnisse.innerHTML = neu.innerHTML;
                    ergebnisse.setAttribute('data-reference-total', neu.getAttribute('data-reference-total') || '');
                    optionenAbgleichen(geholt);
                    trefferAnzeigen();
                    lichtkastenNeuBinden();
                    ergebnisse.dispatchEvent(new CustomEvent('references:updated', { bubbles: true }));
                })
                .catch(function (fehler) {
                    if (fehler.name === 'AbortError') {
                        return;
                    }
                    window.location.href = seitenAdresse(stand);
                })
                .then(function () {
                    // Nur aufraeumen, wenn inzwischen keine neuere Anfrage
                    // laeuft - sonst nimmt die abgebrochene der nachfolgenden
                    // ihren Ladezustand weg.
                    if (laufend === dieser) {
                        ergebnisse.classList.remove(LAUFEND);
                        ergebnisse.removeAttribute('aria-busy');
                        laufend = null;
                    }
                });
        }

        /** Adresszusatz setzen; das loest hashchange und damit das Laden aus. */
        function standSetzen(stand) {
            var neuerHash = alsHash(stand);
            if (neuerHash === window.location.hash || (neuerHash === '' && window.location.hash === '')) {
                laden(stand);
                return;
            }
            if (neuerHash === '') {
                // Ein leerer Adresszusatz laesst sich nicht ueber location.hash
                // setzen, ohne ein einzelnes Doppelkreuz stehen zu lassen.
                window.history.pushState({}, '', window.location.pathname + window.location.search);
                laden(stand);
                return;
            }
            window.location.hash = neuerHash;
        }

        // --- Ereignisse ------------------------------------------------------

        formular.addEventListener('change', function (ereignis) {
            if (ereignis.target.tagName === 'SELECT') {
                geaendertImPanel = true;
                zaehlerAktualisieren();
                standSetzen(standAusFeldern());
            }
        });

        // Wer im Panel gefiltert hat und es schliesst, soll die neue Liste
        // von ihrem Anfang an sehen, nicht mitten in der alten.
        if (panel) {
            panel.addEventListener('hidden.bs.offcanvas', function () {
                if (geaendertImPanel) {
                    geaendertImPanel = false;
                    anDenAnfang(ergebnisse);
                }
            });
        }

        // Der Reiter schwebt nur, solange die Liste im Bild ist - ueber dem
        // Seitenkopf oder dem Fuss waere er ein Fremdkoerper.
        if (reiter && 'IntersectionObserver' in window) {
            reiter.classList.add('reference__filter-toggle--weg');
            new IntersectionObserver(function (eintraege) {
                reiter.classList.toggle('reference__filter-toggle--weg', !eintraege[0].isIntersecting);
            }).observe(ergebnisse);
        }

        formular.addEventListener('submit', function (ereignis) {
            ereignis.preventDefault();
            standSetzen(standAusFeldern());
        });

        // Blaettern und die Filter-Chips tragen echte Adressen, damit sie ohne
        // JavaScript funktionieren. Hier lesen wir ihre Argumente aus und
        // schreiben daraus den Adresszusatz.
        ergebnisse.addEventListener('click', function (ereignis) {
            var verweis = ereignis.target.closest('a.reference__pagination-link, a.reference__filter-chip');
            if (!verweis || ereignis.metaKey || ereignis.ctrlKey || ereignis.shiftKey || ereignis.button !== 0) {
                return;
            }
            ereignis.preventDefault();

            var argumente = new URL(verweis.href, window.location.href).searchParams;
            var kategorien = [];
            argumente.forEach(function (wert, name) {
                if (/^tx_references_list\[categories\]\[\d+\]$/.test(name) && wert) {
                    kategorien.push(wert);
                }
            });
            var stand = {
                kategorien: kategorien,
                seite: parseInt(argumente.get('tx_references_list[currentPage]'), 10) || 1
            };
            feldernZuweisen(stand);
            standSetzen(stand);
            if (verweis.classList.contains('reference__pagination-link')) {
                // Mobil liegt die Leiste im Panel ausserhalb des Seitenflusses -
                // dann ist der Anfang der Liste das Ziel.
                var imPanel = panel && window.getComputedStyle(panel).position === 'fixed';
                anDenAnfang(imPanel ? ergebnisse : formular);
            }
        });

        window.addEventListener('hashchange', function () {
            var stand = standAusHash();
            if (!stand) {
                // Ein Adresszusatz, der keiner von uns ist - etwa der Anker
                // einer Geraetevorschau. Nur ein leerer bedeutet "Filter weg";
                // ein fremder darf die Liste nicht anruehren.
                if (window.location.hash !== '') {
                    return;
                }
                stand = { kategorien: [], seite: 1 };
            }
            feldernZuweisen(stand);
            laden(stand);
        });

        // --- Beim Laden ------------------------------------------------------

        var ausHash = standAusHash();
        if (ausHash) {
            // Geteilte Adresse: der Server kennt den Adresszusatz nicht, also
            // holen wir die passende Liste nach.
            feldernZuweisen(ausHash);
            laden(ausHash);
        } else if (felder().some(function (feld) { return feld.value; })) {
            // Ohne JavaScript abgeschickt oder altes Lesezeichen: der Server hat
            // schon richtig gerendert. Wir schreiben die Auswahl nur in den
            // Adresszusatz, damit ab hier ein Stand gilt statt zwei.
            var stand = standAusFeldern();
            window.history.replaceState({}, '', window.location.pathname + alsHash(stand));
        }
    }

    function start() {
        document.querySelectorAll('form[data-reference-filter="form"]').forEach(einrichten);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
