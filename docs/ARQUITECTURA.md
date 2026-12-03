# Arquitectura

```
electron/main.js        Proceso principal: protocolo local zinarix://app, GPU, diálogos, autoprueba
electron/preload.js     Puente seguro (contextIsolation) → window.zinarixHost
src/index.html          Interfaz (barra superior, paneles, visor, dock inferior)
src/styles/zinarix.css  Estilo original
src/js/app.js           Controlador: bucle, paneles, menús, atajos, grabación, proyectos, presentación, autoprueba
src/js/core/            hardware.js (niveles), charts.js (gráficas), recorder.js (WebM), project.js (.zinarix/CSV), ui.js
src/js/engines/         viewport.js (three.js + cámara libre), volumetric.js (puente con Trinity)
src/js/physics/         rigid.js, fluid.js, structure.js, nbody.js  — módulos puros sin DOM, probados en Node
src/js/experiments/     un archivo por experimento + volumetric-scenes.js (GLSL originales)
src/js/editor/          scripting.js (Zinarix Script)
src/engines/trinity/    Trinity (MIT) + embed.html (integración Zinarix)
test/                   pruebas unitarias (node --test)
```

## Interfaz de un experimento

Cada experimento exporta `{ id, name, category, icon, engine: 'scene' | 'volumetric', description, equations, presentation, create(ctx) }`. La instancia implementa `params()`, `setParam()`, `step(dt)`, `frame()`, `sample()`, `charts()`, `hud()`, `reset()`, `serialize()`/`deserialize()`, `dispose()` y, opcionalmente, `setGravity()`, `selection()`, `outliner()`, `tools()`, `scriptApi()`, `afterSample()`.

## Motores

- **Escena 3D**: el bucle principal avanza la física en CPU con paso fijo y escala temporal (cámara lenta), y three.js dibuja en WebGL2 (GPU).
- **Volumétrico**: Trinity corre en un iframe del mismo origen con su propio contexto WebGL2; todo el cálculo de Navier–Stokes y el raymarching se hacen en la GPU. Zinarix controla uniformes, programas, escala temporal y lee el plano medio de los campos para las gráficas.

## Seguridad

`contextIsolation`, `sandbox` y sin `nodeIntegration`; el protocolo local impide salir de la carpeta de la aplicación; la navegación externa se abre en el navegador del sistema. Zinarix Script y los programas GLSL los escribe el propio usuario y se ejecutan localmente.
