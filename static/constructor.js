/*
 * Constructor de promociones (prototipo del "constructor visual de reglas").
 *
 * El área comercial arma cada promoción con formularios. Por debajo:
 *   1. La página genera la regla en el DSL (SI … ENTONCES APLICAR DESCUENTO(…)).
 *   2. El mismo compilador del proyecto la analiza: léxico, sintáctico (ANTLR),
 *      semántico y colisiones entre todas las promociones de la campaña.
 *   3. Los resultados vuelven como mensajes simples para el usuario.
 *
 * El formulario respeta las reglas del lenguaje (las mismas que valida el compilador):
 *   - Atributos categóricos: solo «=» y «!=», con los valores del dominio.
 *   - Atributos numéricos: =, !=, >, >=, <, <=, con enteros ≥ 0 (T_NUM = D+).
 *   - Periodos: TIEMPO(…) con los periodos del dominio, o NO TIEMPO(…).
 *   - Descuento: entero entre 0 y 100 (T_PORCENTAJE = D+%).
 * Las demás validaciones (contradicciones, rangos del dominio, colisiones) las hace el compilador.
 */
(function () {
  "use strict";

  var ARCHIVOS_PYTHON = [
    "lexer.py", "automatas.py", "sintactico.py", "semantico.py", "compilador.py", "dominio.json",
    "generado/ReglasDescuentoLexer.py", "generado/ReglasDescuentoParser.py", "generado/ReglasDescuentoVisitor.py"
  ];
  var PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js";
  var CLAVE_CAMPANA = "constructor-campana";
  var CLAVE_TRASPASO = "dsl-desde-constructor";

  // Cómo se lee cada atributo en una frase para el usuario.
  var ETIQUETAS = {
    "CLIENTE.nivel": "el nivel del cliente",
    "CLIENTE.tipo": "el tipo de cliente",
    "CLIENTE.edad": "la edad del cliente",
    "CLIENTE.compras": "las compras anteriores del cliente",
    "COMPRA.total": "el total de la compra (S/)",
    "COMPRA.cantidad": "la cantidad de productos",
    "COMPRA.categoria": "la categoría de la compra",
    "COMPRA.canal": "el canal de venta"
  };
  var OPERADORES_CATEGORICOS = [["=", "es"], ["!=", "no es"]];
  var OPERADORES_NUMERICOS = [["=", "es igual a"], ["!=", "es distinto de"], [">", "es mayor que"],
    [">=", "es mayor o igual a"], ["<", "es menor que"], ["<=", "es menor o igual a"]];

  var $ = function (id) { return document.getElementById(id); };
  var motor = null, dominio = null, campana = [], editando = null, ultimo = null;

  // ------------------------------------------------------------------ utilidades

  function el(tag, attrs, contenido) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (contenido != null) {
      (Array.isArray(contenido) ? contenido : [contenido]).forEach(function (c) {
        n.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
      });
    }
    return n;
  }
  function vaciar(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function guardarLocal() { try { localStorage.setItem(CLAVE_CAMPANA, JSON.stringify(campana)); } catch (e) { /* sin almacenamiento */ } }
  function leerLocal() { try { return JSON.parse(localStorage.getItem(CLAVE_CAMPANA) || "[]"); } catch (e) { return []; } }

  function info(objeto, atributo) { return dominio.objetos[objeto][atributo]; }
  function etiqueta(clave) {
    if (ETIQUETAS[clave]) return ETIQUETAS[clave];
    var p = clave.split("."); return info(p[0], p[1]).descripcion.toLowerCase();
  }
  function textoOperador(op, categorico) {
    var lista = categorico ? OPERADORES_CATEGORICOS : OPERADORES_NUMERICOS;
    for (var i = 0; i < lista.length; i++) if (lista[i][0] === op) return lista[i][1];
    return op;
  }

  // ------------------------------------------------------------------ motor (Flask o Pyodide)

  async function motorServidor() {
    var r = await fetch("api/catalogo");
    if (!r.ok) throw new Error("sin API");
    var cat = await r.json();
    return {
      nombre: "Python + Flask (servidor)", dominio: cat.dominio,
      compilar: async function (texto) {
        var res = await fetch("api/compilar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo: texto }) });
        return res.json();
      }
    };
  }

  function cargarScript(src) {
    return new Promise(function (ok, mal) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = mal; document.head.appendChild(s); });
  }

  async function motorNavegador() {
    $("texto-guardar").textContent = "Cargando Python en el navegador…";
    await cargarScript(PYODIDE);
    var py = await loadPyodide();
    await py.loadPackage("micropip");
    await py.pyimport("micropip").install("antlr4-python3-runtime==4.13.2");
    var textos = await Promise.all(ARCHIVOS_PYTHON.map(function (f) {
      return fetch(f).then(function (r) { if (!r.ok) throw new Error(f); return r.text(); });
    }));
    var dir = py.FS.cwd();
    py.FS.mkdirTree(dir + "/generado");
    ARCHIVOS_PYTHON.forEach(function (f, i) { py.FS.writeFile(dir + "/" + f, textos[i]); });
    py.FS.writeFile(dir + "/generado/__init__.py", "");
    return {
      nombre: "Python en el navegador (Pyodide)",
      dominio: JSON.parse(textos[ARCHIVOS_PYTHON.indexOf("dominio.json")]),
      compilar: async function (texto) { return JSON.parse(py.pyimport("compilador").compilar_json(texto)); }
    };
  }

  // ------------------------------------------------------------------ formulario

  function opcionesAtributos(sel, objeto) {
    vaciar(sel);
    Object.keys(dominio.objetos[objeto]).forEach(function (a) {
      sel.appendChild(el("option", { value: a }, etiqueta(objeto + "." + a).replace(/^(el|la|las) /, "")));
    });
  }

  function filaCondicion(valores) {
    valores = valores || {};
    var fila = el("div", { "class": "condicion" });
    var objeto = el("select", { "class": "selector", "aria-label": "Objeto" }, [el("option", { value: "CLIENTE" }, "Cliente"), el("option", { value: "COMPRA" }, "Compra")]);
    var atributo = el("select", { "class": "selector", "aria-label": "Atributo" });
    var operador = el("select", { "class": "selector", "aria-label": "Operador" });
    var valor = el("span", { "class": "valor" });
    var quitar = el("button", { type: "button", "class": "boton boton-icono", "aria-label": "Quitar condición", title: "Quitar condición" }, "×");

    function refrescarValor(mantener) {
      var inf = info(objeto.value, atributo.value), categorico = inf.tipo === "categorico";
      var opActual = operador.value;
      vaciar(operador);
      (categorico ? OPERADORES_CATEGORICOS : OPERADORES_NUMERICOS).forEach(function (o) { operador.appendChild(el("option", { value: o[0] }, o[1])); });
      if (mantener && opActual) operador.value = opActual;
      if (!operador.value) operador.selectedIndex = 0;
      var anterior = valor.firstChild ? valor.firstChild.value : null;
      vaciar(valor);
      var campo;
      if (categorico) {
        campo = el("select", { "class": "selector", "aria-label": "Valor" });
        inf.valores.forEach(function (v) { campo.appendChild(el("option", { value: v }, v)); });
      } else {
        // T_NUM = D+: solo enteros sin signo.
        campo = el("input", { "class": "entrada", type: "number", min: "0", step: "1", inputmode: "numeric", "aria-label": "Valor", placeholder: "0" });
      }
      if (mantener && anterior != null) campo.value = anterior;
      valor.appendChild(campo);
      campo.addEventListener("input", actualizarLectura);
      campo.addEventListener("change", actualizarLectura);
    }

    objeto.addEventListener("change", function () { opcionesAtributos(atributo, objeto.value); refrescarValor(false); actualizarLectura(); });
    atributo.addEventListener("change", function () { refrescarValor(false); actualizarLectura(); });
    operador.addEventListener("change", actualizarLectura);
    quitar.addEventListener("click", function () { fila.remove(); actualizarLectura(); });

    objeto.value = valores.objeto || "CLIENTE";
    opcionesAtributos(atributo, objeto.value);
    if (valores.atributo) atributo.value = valores.atributo;
    refrescarValor(false);
    if (valores.operador) operador.value = valores.operador;
    if (valores.valor != null) valor.firstChild.value = valores.valor;

    fila.appendChild(objeto); fila.appendChild(atributo); fila.appendChild(operador); fila.appendChild(valor); fila.appendChild(quitar);
    fila.leer = function () {
      return { objeto: objeto.value, atributo: atributo.value, operador: operador.value, valor: valor.firstChild.value.trim() };
    };
    $("condiciones").appendChild(fila);
    return fila;
  }

  function leerFormulario() {
    return {
      nombre: $("nombre").value.trim().replace(/[\r\n]+/g, " "),
      combinacion: $("combinacion").value,
      condiciones: Array.prototype.map.call($("condiciones").children, function (f) { return f.leer(); }),
      modoPeriodo: $("modo-periodo").value,
      periodo: $("periodo").value,
      descuento: $("descuento").value.trim()
    };
  }

  // Errores de forma que el formulario debe impedir (las reglas del lenguaje).
  function erroresDeForma(p) {
    var e = [];
    if (!p.nombre) e.push("Escribe un nombre para la promoción.");
    if (!p.condiciones.length && !p.modoPeriodo) e.push("Agrega al menos una condición o un periodo.");
    p.condiciones.forEach(function (c, i) {
      if (info(c.objeto, c.atributo).tipo === "numerico" && !/^\d+$/.test(c.valor)) {
        e.push("Condición " + (i + 1) + ": escribe un número entero sin decimales ni signo.");
      }
    });
    if (!/^\d+$/.test(p.descuento) || Number(p.descuento) > 100) e.push("El descuento debe ser un número entero entre 0 y 100.");
    return e;
  }

  // ------------------------------------------------------------------ promoción → DSL y → frase

  function condicionDSL(c) { return c.objeto + "." + c.atributo + " " + c.operador + " " + c.valor; }

  function reglaDSL(p) {
    var partes = p.condiciones.map(condicionDSL);
    var cond = partes.join(p.combinacion === "O" ? " O " : " Y ");
    // NO > Y > O: si las condiciones se unen con O y además hay periodo, se agrupan entre paréntesis.
    if (p.modoPeriodo) {
      var tiempo = (p.modoPeriodo === "excepto" ? "NO " : "") + "TIEMPO(" + p.periodo + ")";
      if (partes.length > 1 && p.combinacion === "O") cond = "(" + cond + ")";
      cond = cond ? cond + " Y " + tiempo : tiempo;
    }
    return "SI " + cond + " ENTONCES APLICAR DESCUENTO(" + Number(p.descuento) + "%)";
  }

  function campanaDSL() {
    return campana.map(function (p) { return "// " + p.nombre + "\n" + reglaDSL(p); }).join("\n\n") + "\n";
  }

  function frase(p) {
    var partes = p.condiciones.map(function (c) {
      var cat = info(c.objeto, c.atributo).tipo === "categorico";
      return etiqueta(c.objeto + "." + c.atributo) + " " + textoOperador(c.operador, cat) + " " + (c.valor || "…");
    });
    var texto = partes.join(p.combinacion === "O" ? " o " : " y ");
    if (p.modoPeriodo && p.periodo) {
      var nombreP = "«" + (dominio.periodos[p.periodo] || p.periodo) + "»";
      texto += (texto ? ", " : "") + (p.modoPeriodo === "excepto" ? "excepto en el periodo " : "en el periodo ") + nombreP;
    }
    return (texto ? "Si " + texto : "Siempre") + ", aplicar " + (p.descuento || "…") + " % de descuento.";
  }

  function actualizarLectura() {
    var p = leerFormulario();
    $("lectura").textContent = "Así se lee: " + frase(p);
  }

  // ------------------------------------------------------------------ compilar la campaña

  function humanizarEjemplo(ejemplo) {
    return ejemplo.split(", ").map(function (parte) {
      var m = parte.match(/^TIEMPO\((\w+)\)$/);
      if (m) return "en el periodo «" + (dominio.periodos[m[1]] || m[1]) + "»";
      m = parte.match(/^(\w+\.\w+) = (.+)$/);
      if (m) return etiqueta(m[1]).replace(/^(el|la|las) /, "") + ": " + m[2];
      return parte;
    }).join("; ");
  }

  function sinPosicion(mensaje) {
    var m = mensaje.replace(/^Línea \d+, columna \d+: /, "");
    return m.charAt(0).toUpperCase() + m.slice(1);
  }

  async function compilarCampana() {
    pintarDebajo(null);
    if (!campana.length) { ultimo = null; pintarCampana(); return; }
    ultimo = await motor.compilar(campanaDSL());
    pintarCampana();
    pintarDebajo(ultimo);
  }

  function diagnostico(i) {
    // Estado y mensajes de la promoción i (regla R{i+1}) según el compilador.
    var r = ultimo, id = "R" + (i + 1), d = { estado: "pendiente", mensajes: [] };
    if (!r) return d;
    if (!r.semantico) {
      d.estado = "rechazada";
      var errs = r.fase_con_error === "léxico" ? r.lexico.errores : r.sintactico.errores.map(function (e) { return e.mensaje; });
      d.mensajes = errs.map(function (e) { return "Error " + r.fase_con_error + ": " + sinPosicion(e); });
      return d;
    }
    var s = r.semantico, regla = s.objeto_json.reglas[i];
    d.estado = regla ? regla.estado : "pendiente";
    s.errores.filter(function (e) { return e.regla === id; }).forEach(function (e) { d.mensajes.push(sinPosicion(e.mensaje)); });
    s.advertencias.filter(function (e) { return e.regla === id; }).forEach(function (e) { d.mensajes.push(sinPosicion(e.mensaje)); });
    s.colisiones.filter(function (c) { return c.reglas.indexOf(id) !== -1; }).forEach(function (c) {
      var otra = c.reglas[0] === id ? c.reglas[1] : c.reglas[0];
      var nombreOtra = campana[Number(otra.slice(1)) - 1].nombre;
      d.mensajes.push("Choca con «" + nombreOtra + "»: por ejemplo, con " + humanizarEjemplo(c.ejemplo) + ", el cliente recibiría " +
        c.descuentos.join(" % + ") + " % = " + c.acumulado + " % de descuento.");
    });
    return d;
  }

  var ESTADOS = {
    aceptada: ["Lista para activarse", "bien"],
    en_colision: ["En conflicto", "aviso-texto"],
    rechazada: ["Con error", "mal"],
    pendiente: ["Analizando…", "tenue"]
  };

  function pintarCampana() {
    var lista = vaciar($("lista-promociones"));
    campana.forEach(function (p, i) {
      var d = diagnostico(i), e = ESTADOS[d.estado] || ESTADOS.pendiente;
      var editar = el("button", { type: "button", "class": "boton" }, "Editar");
      var borrar = el("button", { type: "button", "class": "boton" }, "Eliminar");
      editar.addEventListener("click", function () { editarPromocion(i); });
      borrar.addEventListener("click", function () { campana.splice(i, 1); guardarLocal(); if (editando === i) cancelarEdicion(); compilarCampana(); });
      var mensajes = el("ul", { "class": "mensajes" });
      d.mensajes.forEach(function (m) { mensajes.appendChild(el("li", null, m)); });
      lista.appendChild(el("li", { "class": "promocion promocion-" + d.estado }, [
        el("div", { "class": "promocion-cabeza" }, [
          el("strong", null, p.nombre),
          el("span", { "class": "insignia " + e[1] }, e[0])
        ]),
        el("p", { "class": "promocion-frase" }, frase(p)),
        mensajes,
        el("div", { "class": "promocion-acciones" }, [editar, borrar])
      ]));
    });
    var est = $("estado-campana");
    if (!campana.length) { est.className = "estado-campana tenue"; est.textContent = "Todavía no hay promociones. Crea una o carga la campaña de ejemplo."; return; }
    if (!ultimo) { est.className = "estado-campana tenue"; est.textContent = "Analizando la campaña…"; return; }
    var r = ultimo.semantico ? ultimo.semantico.objeto_json.resumen : null;
    if (r && ultimo.semantico.objeto_json.listo_para_activar) {
      est.className = "estado-campana bien"; est.textContent = campana.length + (campana.length === 1 ? " promoción, lista" : " promociones, todas listas") + " para activarse.";
    } else if (r) {
      var partes = [];
      if (r.en_colision) partes.push(r.en_colision + " en conflicto");
      if (r.rechazadas) partes.push(r.rechazadas + " con error");
      est.className = "estado-campana aviso-texto";
      est.textContent = "Revisa la campaña: " + partes.join(" y ") + "." + (r.aceptadas ? " " + (r.aceptadas === 1 ? "La otra está lista." : "Las otras " + r.aceptadas + " están listas.") : "");
    } else {
      est.className = "estado-campana mal"; est.textContent = "No se pudo analizar la campaña.";
    }
  }

  function pintarDebajo(r) {
    $("dsl-generado").textContent = campana.length ? campanaDSL() : "// Aún no hay promociones.";
    var t = vaciar($("tuberia")), col = vaciar($("colisiones-tecnicas"));
    $("json-generado").textContent = r && r.semantico ? JSON.stringify(r.semantico.objeto_json, null, 2) : "";
    if (!r) return;
    var sem = r.semantico;
    [["Léxico", r.lexico.ok ? "ok" : "error", r.lexico.tokens.length + " tokens"],
     ["Sintáctico", !r.sintactico ? "omitido" : r.sintactico.ok ? "ok" : "error", r.sintactico && r.sintactico.ok ? r.sintactico.reglas.length + " reglas" : "—"],
     ["Semántico", !sem ? "omitido" : !sem.ok ? "error" : sem.colisiones.length ? "aviso" : "ok", sem ? sem.colisiones.length + " colisiones · " + sem.errores.length + " errores" : "—"],
     ["JSON", !sem ? "omitido" : sem.objeto_json.listo_para_activar ? "ok" : "aviso", sem ? sem.objeto_json.resumen.aceptadas + " de " + sem.objeto_json.resumen.reglas + " aceptadas" : "—"]
    ].forEach(function (f, i) {
      t.appendChild(el("li", { "class": "fase fase-" + f[1] }, [el("b", null, (i + 1) + ". " + f[0]), el("span", null, f[2])]));
    });
    if (!sem || !sem.colisiones.length) { col.appendChild(el("p", { "class": "nota" }, "Ninguna.")); return; }
    var filas = sem.colisiones.map(function (c) {
      return el("tr", null, [el("td", { "class": "lexema" }, c.reglas.join(" y ")), el("td", { "class": "lexema" }, c.descuentos.join("% + ") + "%"),
        el("td", { "class": "lexema mal" }, c.acumulado + "%"), el("td", { "class": "lexemas" }, c.ejemplo)]);
    });
    var tb = el("tbody", null, filas);
    col.appendChild(el("div", { "class": "marco-tabla" }, el("table", null, [
      el("thead", null, el("tr", null, ["Reglas", "Descuentos", "Acumulado", "Ejemplo de transacción"].map(function (h) { return el("th", { scope: "col" }, h); }))), tb])));
  }

  // ------------------------------------------------------------------ guardar / editar

  function reiniciarFormulario() {
    $("nombre").value = "";
    $("combinacion").value = "Y";
    vaciar($("condiciones"));
    filaCondicion();
    $("modo-periodo").value = ""; $("periodo").disabled = true;
    $("descuento").value = "10";
    $("aviso-formulario").hidden = true;
    actualizarLectura();
  }

  function cargarEnFormulario(p) {
    $("nombre").value = p.nombre;
    $("combinacion").value = p.combinacion;
    vaciar($("condiciones"));
    p.condiciones.forEach(function (c) { filaCondicion(c); });
    $("modo-periodo").value = p.modoPeriodo || "";
    $("periodo").disabled = !p.modoPeriodo;
    if (p.periodo) $("periodo").value = p.periodo;
    $("descuento").value = p.descuento;
    actualizarLectura();
  }

  function editarPromocion(i) {
    editando = i;
    cargarEnFormulario(campana[i]);
    $("titulo-formulario").textContent = "Editar: " + campana[i].nombre;
    $("texto-guardar").textContent = "Guardar cambios";
    $("cancelar").hidden = false;
    $("nueva").scrollIntoView({ behavior: "smooth" });
  }

  function cancelarEdicion() {
    editando = null;
    $("titulo-formulario").textContent = "Nueva promoción";
    $("texto-guardar").textContent = "Guardar promoción";
    $("cancelar").hidden = true;
    reiniciarFormulario();
  }

  $("formulario").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (!motor) return;
    var p = leerFormulario(), errores = erroresDeForma(p), aviso = $("aviso-formulario");
    vaciar(aviso);
    if (errores.length) {
      aviso.hidden = false;
      var ul = el("ul"); errores.forEach(function (e) { ul.appendChild(el("li", null, e)); });
      aviso.appendChild(el("strong", null, "Revisa el formulario.")); aviso.appendChild(ul);
      return;
    }
    aviso.hidden = true;
    if (!p.modoPeriodo) p.periodo = "";
    p.descuento = String(Number(p.descuento));
    if (editando != null) campana[editando] = p; else campana.push(p);
    guardarLocal();
    cancelarEdicion();
    await compilarCampana();
    $("campana").scrollIntoView({ behavior: "smooth" });
  });

  $("agregar-condicion").addEventListener("click", function () { filaCondicion(); actualizarLectura(); });
  $("cancelar").addEventListener("click", cancelarEdicion);
  $("modo-periodo").addEventListener("change", function () { $("periodo").disabled = !this.value; actualizarLectura(); });
  ["nombre", "combinacion", "periodo", "descuento"].forEach(function (id) {
    $(id).addEventListener("input", actualizarLectura); $(id).addEventListener("change", actualizarLectura);
  });
  $("vaciar").addEventListener("click", function () { campana = []; guardarLocal(); cancelarEdicion(); compilarCampana(); });
  $("cargar-ejemplo").addEventListener("click", function () {
    campana = [
      { nombre: "VIP todo el año", combinacion: "Y", condiciones: [{ objeto: "CLIENTE", atributo: "nivel", operador: "=", valor: "VIP" }], modoPeriodo: "", periodo: "", descuento: "15" },
      { nombre: "Compras grandes", combinacion: "Y", condiciones: [{ objeto: "COMPRA", atributo: "total", operador: ">", valor: "500" }, { objeto: "CLIENTE", atributo: "nivel", operador: "!=", valor: "VIP" }], modoPeriodo: "", periodo: "", descuento: "10" },
      { nombre: "Juguetes en Navidad", combinacion: "Y", condiciones: [{ objeto: "COMPRA", atributo: "categoria", operador: "=", valor: "juguetes" }, { objeto: "CLIENTE", atributo: "nivel", operador: "!=", valor: "VIP" }, { objeto: "COMPRA", atributo: "total", operador: "<=", valor: "500" }], modoPeriodo: "solo", periodo: "navidad", descuento: "8" }
    ];
    guardarLocal(); cancelarEdicion(); compilarCampana();
  });
  $("abrir-compilador").addEventListener("click", function () {
    try { sessionStorage.setItem(CLAVE_TRASPASO, campanaDSL()); } catch (e) { /* sin almacenamiento */ }
    location.href = "analizador.html#compilador";
  });

  // ------------------------------------------------------------------ inicio

  async function iniciar() {
    try {
      try { motor = await motorServidor(); } catch (e) { motor = await motorNavegador(); }
      dominio = motor.dominio;
      var periodo = $("periodo");
      Object.keys(dominio.periodos).forEach(function (k) { periodo.appendChild(el("option", { value: k }, dominio.periodos[k])); });
      $("pie-motor").textContent = "Compilador: " + motor.nombre;
      campana = leerLocal().filter(function (p) { return p && p.condiciones; });
      cancelarEdicion();
      $("guardar").disabled = false;
      await compilarCampana();
    } catch (e) {
      console.error(e);
      $("texto-guardar").textContent = "No disponible";
      $("estado-campana").textContent = "No se pudo cargar el compilador. Revisa tu conexión y recarga la página.";
    }
  }

  iniciar();
})();
