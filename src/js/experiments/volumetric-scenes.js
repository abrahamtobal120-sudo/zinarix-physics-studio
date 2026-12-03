// =============================================================================
// Zinarix Physics Studio — Escenas volumétricas originales para el solver GPU
// Copyright (c) 2026 Zinarix — Licencia MIT.
// Programas GLSL escritos para la interfaz de programas de Trinity
// (Common / Initial / Inject / Influence / Collide / Render).
// La función colorTemperatureToRGB procede de los presets de Trinity (MIT,
// (c) 2020 Jamie Portsmouth), que a su vez cita su origen en BlenderArtists.
// =============================================================================

const BLACKBODY = `
// Aproximación del color de cuerpo negro (1000–40000 K). Origen: presets de Trinity (MIT).
vec3 colorTemperatureToRGB(const in float temperature)
{
  mat3 m = (temperature <= 6500.0) ? mat3(vec3(0.0, -2902.1955373783176, -8257.7997278925690),
                                          vec3(0.0, 1669.5803561666639, 2575.2827530017594),
                                          vec3(1.0, 1.3302673723350029, 1.8993753891711275)) :
                                     mat3(vec3(1745.0425298314172, 1216.6168361476490, -8257.7997278925690),
                                          vec3(-2666.3474220535695, -2173.1012343082230, 2575.2827530017594),
                                          vec3(0.55995389139931482, 0.70381203140554553, 1.8993753891711275));
  return mix(clamp(vec3(m[0] / (vec3(clamp(temperature, 1000.0, 40000.0)) + m[1]) + m[2]), vec3(0.0), vec3(1.0)),
             vec3(1.0), smoothstep(1000.0, 0.0, temperature));
}
float phaseFunction(float mu, float anisotropy)
{
    // Henyey–Greenstein
    const float pi = 3.141592653589793;
    float g = anisotropy; float g2 = g*g;
    return (1.0/(4.0*pi)) * (1.0 - g2) / pow(1.0 - 2.0*g*mu + g2, 1.5);
}
`;

const RENDER_BASE = {
  Nraymarch: 64, spp_per_frame: 1, max_spp: 32, show_bounds: true,
  skyColor: [0.0, 0.0, 0.0], sunColor: [0.85, 0.88, 0.95], sunPower: 0.6, sunLatitude: 60, sunLongitude: 135,
  colliderSpec: [0.4, 0.45, 0.5], colliderDiffuse: [0.16, 0.18, 0.22], colliderRoughness: 0.35,
  exposure: 1.6, gamma: 2.2, saturation: 1.0, anisotropy: 0.5, extinctionScale: 0.0, emissionScale: 0.0,
  blackbodyEmission: 0.0, TtoKelvin: 1.0
};

// -----------------------------------------------------------------------------
// 1. Fuego y humo volumétrico — quemador de gas con combustión de un paso
// -----------------------------------------------------------------------------
const FIRE = {
  common: `// Zinarix · Fuego y humo volumétrico (MIT)
// T.r = exceso de temperatura, T.g = fracción de combustible, T.b = humo acumulado
uniform float gravedad;           // {"name":"gravedad","label":"Gravedad relativa g/g₀","min":0.0,"max":3.0,"step":0.01,"default":1.0}
uniform float flotabilidad;       // {"name":"flotabilidad","label":"Coef. de flotabilidad β","min":0.0,"max":0.05,"step":0.0005,"default":0.003}
uniform float peso_humo;          // {"name":"peso_humo","label":"Peso del hollín","min":0.0,"max":0.5,"step":0.005,"default":0.05}
uniform float caudal_combustible; // {"name":"caudal_combustible","label":"Caudal de combustible","min":0.0,"max":1.0,"step":0.01,"default":0.6}
uniform float velocidad_salida;   // {"name":"velocidad_salida","label":"Velocidad de salida del gas","min":0.0,"max":3.0,"step":0.01,"default":0.6}
uniform float radio_quemador;     // {"name":"radio_quemador","label":"Radio del quemador (fracción)","min":0.02,"max":0.3,"step":0.005,"default":0.12}
uniform float temp_ignicion;      // {"name":"temp_ignicion","label":"Temperatura de ignición","min":1.0,"max":60.0,"step":0.5,"default":12.0}
uniform float velocidad_reaccion; // {"name":"velocidad_reaccion","label":"Velocidad de reacción","min":0.0,"max":1.0,"step":0.01,"default":0.25}
uniform float calor_combustion;   // {"name":"calor_combustion","label":"Calor de combustión","min":0.0,"max":600.0,"step":1.0,"default":140.0}
uniform float enfriamiento;       // {"name":"enfriamiento","label":"Retención térmica por paso","min":0.9,"max":1.0,"step":0.001,"default":0.975}
uniform float hollin;             // {"name":"hollin","label":"Producción de hollín (humo)","min":0.0,"max":0.3,"step":0.001,"default":0.04}
uniform float viento;             // {"name":"viento","label":"Viento lateral","min":0.0,"max":1.0,"step":0.01,"default":0.0}
uniform float obstaculo;          // {"name":"obstaculo","label":"Radio del obstáculo (0 = ninguno)","min":0.0,"max":0.35,"step":0.01,"default":0.0}
uniform vec3  humo_absorcion;     // {"name":"humo_absorcion","default":[0.35,0.33,0.3],"scale":1.0}
uniform vec3  humo_dispersion;    // {"name":"humo_dispersion","default":[0.25,0.25,0.26],"scale":1.0}
uniform float TtoKelvin;          // {"name":"TtoKelvin","label":"Escala T→Kelvin","min":0.0,"max":40.0,"step":0.1,"default":9.0}
float Tambient;
void init() { Tambient = 0.0; }
`,
  initial: `void initial_conditions(in vec3 wsP, in vec3 L, in float dL,
                        inout vec3 v, inout vec4 T, inout vec3 medium, inout vec3 mediumAlbedo)
{
    v = vec3(0.0); T = vec4(Tambient, 0.0, 0.0, 0.0); medium = vec3(0.0); mediumAlbedo = vec3(0.5);
}
`,
  inject: `void inject(in vec3 wsP, in float time, in vec3 L, in float dL,
            inout vec3 v, inout vec3 vInflow, inout vec4 T, inout vec4 Tinflow,
            inout vec3 mediumInflow, inout vec3 mediumAlbedo)
{
    vec3 c = vec3(0.5*L.x, 0.05*L.y, 0.5*L.z);
    float rb = radio_quemador * L.x;
    float rr = length((wsP - c).xz) / rb;
    // Quemador: inyección de combustible gaseoso con perfil parabólico (Poiseuille)
    if (rr < 1.0 && abs(wsP.y - c.y) < 2.0*dL)
    {
        float prof = 1.0 - rr*rr;
        vInflow.y += velocidad_salida * prof;
        Tinflow.g += caudal_combustible * prof;
        // llama piloto: mantiene la ignición en la boca del quemador
        T.r = max(T.r, temp_ignicion * 1.2 * prof);
    }
    // Combustión de un paso: combustible + O2 → productos + calor + hollín
    float fuel = max(T.g, 0.0);
    float ignite = smoothstep(0.8*temp_ignicion, temp_ignicion, T.r);
    float burn = min(fuel, velocidad_reaccion * fuel * ignite);
    Tinflow.g -= burn;
    Tinflow.r += calor_combustion * burn;
    Tinflow.b += hollin * burn;
    vec3 ext = humo_absorcion + humo_dispersion;
    mediumInflow += ext * hollin * burn * 40.0;
    mediumAlbedo = humo_dispersion / max(ext, vec3(1.0e-4));
    // Pérdida térmica (radiación + mezcla con aire frío), ley exponencial
    T.r = Tambient + (T.r - Tambient) * enfriamiento;
    // Viento lateral: condición de Dirichlet en la cara x = 0
    if (wsP.x < 2.0*dL) v.x = viento;
    // Limitador CFL y protección numérica (estabilidad del esquema explícito)
    if (any(isnan(v)) || any(isinf(v))) v = vec3(0.0);
    float spd = length(v); if (spd > 4.0) v *= 4.0 / spd;
}
`,
  influence: `vec3 externalForces(in vec3 wsP, in float time, in vec3 L, in float dL,
                    in vec3 v, in float P, in vec4 T, in vec3 medium)
{
    // Aproximación de Boussinesq: f = g·[β(T − T0) − α·ρ_hollín] ŷ
    float rhoSoot = (medium.r + medium.g + medium.b) / 3.0;
    float fy = gravedad * (flotabilidad * (T.r - Tambient) - peso_humo * rhoSoot);
    return vec3(0.0, fy, 0.0);
}
`,
  collide: `float collisionSDF(in vec3 wsP, in float time, in vec3 L, in float dL)
{
    // Suelo + obstáculo esférico opcional sobre la llama
    float floorSDF = wsP.y - 2.0*dL;
    if (obstaculo <= 0.0) return floorSDF;
    vec3 C = vec3(0.5*L.x, 0.55*L.y, 0.5*L.z);
    return min(floorSDF, length(wsP - C) - obstaculo*L.x);
}
`,
  render: BLACKBODY + `
// Emisión térmica: color de cuerpo negro × ley de Stefan–Boltzmann (∝ T⁴)
vec3 temperatureToEmission(in vec4 T)
{
    float t = max(T.r, 0.0);
    return colorTemperatureToRGB(t * TtoKelvin) * pow(t / 100.0, 4.0);
}
void mediumRemap(inout vec3 medium, inout vec3 mediumAlbedo) {}
`
};

// -----------------------------------------------------------------------------
// 2. Tornado — cámara de vórtice tipo Ward (Ward 1972): rotación periférica
//    impuesta + extracción por la parte superior. La convergencia radial
//    concentra el momento angular (conservación de r·v_θ) y forma el vórtice.
// -----------------------------------------------------------------------------
const TORNADO = {
  common: `// Zinarix · Tornado en cámara de vórtice tipo Ward (MIT)
uniform float circulacion;        // {"name":"circulacion","label":"Circulación periférica Γ","min":0.0,"max":40.0,"step":0.1,"default":9.0}
uniform float extraccion;         // {"name":"extraccion","label":"Velocidad de extracción superior","min":0.0,"max":3.0,"step":0.01,"default":1.1}
uniform float radio_extraccion;   // {"name":"radio_extraccion","label":"Radio de la salida (fracción)","min":0.05,"max":0.45,"step":0.01,"default":0.18}
uniform float altura_entrada;     // {"name":"altura_entrada","label":"Altura de la entrada de aire (fracción)","min":0.05,"max":0.6,"step":0.01,"default":0.25}
uniform float flotabilidad;       // {"name":"flotabilidad","label":"Flotabilidad de la columna","min":0.0,"max":0.05,"step":0.0005,"default":0.004}
uniform float rotacion_meso;      // {"name":"rotacion_meso","label":"Rotacion del mesociclon","min":0.0,"max":3.0,"step":0.01,"default":1.4}
uniform float umbral_polvo;       // {"name":"umbral_polvo","label":"Velocidad umbral de levantamiento","min":0.0,"max":3.0,"step":0.01,"default":1.2}
uniform float tasa_polvo;         // {"name":"tasa_polvo","label":"Tasa de levantamiento de polvo","min":0.0,"max":0.2,"step":0.001,"default":0.03}
uniform vec3  polvo_absorcion;    // {"name":"polvo_absorcion","default":[0.42,0.36,0.27],"scale":1.0}
uniform vec3  polvo_dispersion;   // {"name":"polvo_dispersion","default":[0.55,0.5,0.42],"scale":1.0}
uniform float TtoKelvin;          // {"name":"TtoKelvin","min":0.0,"max":10.0,"step":0.1,"default":0.0}
float Tambient;
void init() { Tambient = 0.0; }
`,
  initial: `void initial_conditions(in vec3 wsP, in vec3 L, in float dL,
                        inout vec3 v, inout vec4 T, inout vec3 medium, inout vec3 mediumAlbedo)
{
    v = vec3(0.0); T = vec4(0.0); medium = vec3(0.0); mediumAlbedo = vec3(0.5);
}
`,
  inject: `void inject(in vec3 wsP, in float time, in vec3 L, in float dL,
            inout vec3 v, inout vec3 vInflow, inout vec4 T, inout vec4 Tinflow,
            inout vec3 mediumInflow, inout vec3 mediumAlbedo)
{
    vec2 d = (wsP - 0.5*L).xz;
    float r = length(d);
    float R = 0.5*L.x;
    vec2 eth = vec2(-d.y, d.x) / max(r, 1.0e-3);
    // Pantalla rotatoria periférica: v_θ = Γ/(2π r) en el anillo exterior inferior
    if (r > 0.86*R && r < 0.98*R && wsP.y < altura_entrada*L.y)
    {
        // álabes guía: componente tangencial (circulación) + radial convergente
        float vth = circulacion / (2.0*3.14159265*max(r/R, 0.2));
        vec2 er = d / max(r, 1.0e-3);
        float vr = -0.35 * extraccion;
        v.x = eth.x * vth + er.x * vr; v.z = eth.y * vth + er.y * vr;
        v.y = 0.0;
    }
    // Pared cilíndrica de la cámara (sin flujo) por encima de la entrada de aire
    if (r > 0.98*R && wsP.y >= altura_entrada*L.y && wsP.y < 0.92*L.y) v = vec3(0.0);
    if (r > 0.98*R && wsP.y < altura_entrada*L.y) v = vec3(0.0);
    // Ventilador de extracción en la tapa superior
    if (wsP.y > 0.94*L.y && r < radio_extraccion*L.x)
    {
        v = vec3(v.x, extraccion, v.z);
    }
    vec3 ext = polvo_absorcion + polvo_dispersion;
    // Humo trazador emitido en el centro del suelo (visualización de la cámara de Ward)
    if (wsP.y < 4.0*dL && r < 0.12*R)
    {
        mediumInflow = ext * tasa_polvo * 4.0 * (1.0 - r/(0.12*R));
        mediumAlbedo = polvo_dispersion / ext;
        Tinflow.r = 0.5;
    }
    // Levantamiento de polvo: flujo saltante ∝ (|u_h| − u*) donde se supera el umbral
    else if (wsP.y < 4.0*dL && r < 0.35*R)
    {
        float uh = length(v.xz);
        float lift = max(uh - umbral_polvo, 0.0);
        mediumInflow = ext * tasa_polvo * lift;
        mediumAlbedo = polvo_dispersion / ext;
        Tinflow.r = lift * 0.5;
    }
    T.r *= 0.995;
    // Limitador CFL y protección numérica (estabilidad del esquema explícito)
    if (any(isnan(v)) || any(isinf(v))) v = vec3(0.0);
    float spd = length(v); if (spd > 5.0) v *= 5.0 / spd;
}
`,
  influence: `vec3 externalForces(in vec3 wsP, in float time, in vec3 L, in float dL,
                    in vec3 v, in float P, in vec4 T, in vec3 medium)
{
    // Mesociclón en altura: relajación hacia un vórtice de Rankine de radio Rm y
    // succión ascendente (baja presión dinámica). El estiramiento de vorticidad
    // en la convergencia inferior intensifica la rotación cerca del suelo.
    vec2 d = (wsP - 0.5*L).xz;
    float r = length(d);
    vec2 eth = vec2(-d.y, d.x) / max(r, 1.0e-3);
    float Rm = 0.16*L.x;
    float h = smoothstep(0.45*L.y, 0.8*L.y, wsP.y);
    float vtTarget = rotacion_meso * (r < Rm ? r/Rm : Rm/r);
    float vt = dot(v.xz, eth);
    vec2 fth = eth * (vtTarget - vt) * 0.06 * h;
    float fy = flotabilidad * T.r + 0.012 * extraccion * exp(-(r*r)/(Rm*Rm)) * h;
    return vec3(fth.x, fy, fth.y);
}
`,
  collide: `float sdBoxZ(vec3 X, vec3 bmin, vec3 bmax)
{
    vec3 d = abs(X-0.5*(bmin+bmax)) - 0.5*(bmax-bmin);
    return min(max(d.x,max(d.y,d.z)),0.0) + length(max(d,0.0));
}
float collisionSDF(in vec3 wsP, in float time, in vec3 L, in float dL)
{
    // Suelo de la cámara + deflector superior anular (con abertura central)
    float floorSDF = wsP.y - 2.0*dL;
    float r = length((wsP - 0.5*L).xz);
    float lid = max(abs(wsP.y - 0.93*L.y) - 1.5*dL, radio_extraccion*L.x - r);
    return min(floorSDF, lid);
}
`,
  render: BLACKBODY + `
vec3 temperatureToEmission(in vec4 T) { return vec3(0.0); }
void mediumRemap(inout vec3 medium, inout vec3 mediumAlbedo) {}
`
};

// -----------------------------------------------------------------------------
// 3. Túnel de viento experimental — sección de ensayo cerrada con líneas de humo
// -----------------------------------------------------------------------------
const WIND = {
  common: `// Zinarix · Túnel de viento experimental (MIT)
uniform float velocidad;          // {"name":"velocidad","label":"Velocidad de la corriente U∞","min":0.0,"max":2.0,"step":0.01,"default":0.8}
uniform float modelo;             // {"name":"modelo","label":"Modelo (0 esfera,1 cilindro,2 NACA0012,3 cubo,4 cuerpo de Ahmed)","min":0.0,"max":4.0,"step":1.0,"default":1.0}
uniform float tamano;             // {"name":"tamano","label":"Tamaño del modelo (fracción de la altura)","min":0.05,"max":0.5,"step":0.01,"default":0.22}
uniform float angulo_ataque;      // {"name":"angulo_ataque","label":"Ángulo de ataque (°)","min":-20.0,"max":20.0,"step":0.5,"default":6.0}
uniform float separacion_humo;    // {"name":"separacion_humo","label":"Separación de líneas de humo (vóxeles)","min":3.0,"max":20.0,"step":1.0,"default":7.0}
uniform float densidad_humo;      // {"name":"densidad_humo","label":"Densidad del humo trazador","min":0.0,"max":2.0,"step":0.01,"default":0.35}
uniform float turbulencia;        // {"name":"turbulencia","label":"Intensidad de turbulencia de entrada","min":0.0,"max":0.2,"step":0.005,"default":0.01}
uniform vec3  humo_color;         // {"name":"humo_color","default":[0.92,0.95,1.0],"scale":1.0}
uniform float TtoKelvin;          // {"name":"TtoKelvin","min":0.0,"max":10.0,"step":0.1,"default":0.0}
float Tambient;
float PI_Z;
void init() { Tambient = 0.0; PI_Z = 3.141592653589793; }
`,
  initial: `void initial_conditions(in vec3 wsP, in vec3 L, in float dL,
                        inout vec3 v, inout vec4 T, inout vec3 medium, inout vec3 mediumAlbedo)
{
    v = vec3(velocidad, 0.0, 0.0); T = vec4(0.0); medium = vec3(0.0); mediumAlbedo = vec3(0.9);
}
`,
  inject: `float hashZ(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void inject(in vec3 wsP, in float time, in vec3 L, in float dL,
            inout vec3 v, inout vec3 vInflow, inout vec4 T, inout vec4 Tinflow,
            inout vec3 mediumInflow, inout vec3 mediumAlbedo)
{
    // Entrada (Dirichlet): corriente uniforme con turbulencia aleatoria opcional
    if (wsP.x < 3.0*dL)
    {
        float n1 = hashZ(vec3(wsP.yz, time)) - 0.5;
        float n2 = hashZ(vec3(wsP.zy, time + 17.0)) - 0.5;
        v = vec3(velocidad, turbulencia*velocidad*n1, turbulencia*velocidad*n2);
    }
    // Paredes de la sección de ensayo (deslizamiento libre): componente normal nula
    if (wsP.y < 2.0*dL || wsP.y > L.y - 2.0*dL) v.y = 0.0;
    if (wsP.z < 2.0*dL || wsP.z > L.z - 2.0*dL) v.z = 0.0;
    // Peine de humo: filamentos horizontales en el plano medio y planos paralelos
    if (wsP.x > 3.0*dL && wsP.x < 5.0*dL)
    {
        float fy = mod(wsP.y, separacion_humo*dL);
        if (fy < 1.2*dL && abs(wsP.z - 0.5*L.z) < 1.5*dL)
        {
            mediumInflow = humo_color * densidad_humo;
            mediumAlbedo = vec3(0.95);
        }
    }
    // Limitador CFL y protección numérica (estabilidad del esquema explícito)
    if (any(isnan(v)) || any(isinf(v))) v = vec3(0.0);
    float spd = length(v); if (spd > 4.0) v *= 4.0 / spd;
}
`,
  influence: `vec3 externalForces(in vec3 wsP, in float time, in vec3 L, in float dL,
                    in vec3 v, in float P, in vec4 T, in vec3 medium)
{
    return vec3(0.0);
}
`,
  collide: `float sdBoxW(vec3 X, vec3 c, vec3 e)
{
    vec3 d = abs(X - c) - e;
    return min(max(d.x,max(d.y,d.z)),0.0) + length(max(d,0.0));
}
// Perfil simétrico NACA 00xx: y_t = 5t(0.2969√x − 0.1260x − 0.3516x² + 0.2843x³ − 0.1015x⁴)
float sdNACA(vec2 p, float c, float t)
{
    float xc = clamp(p.x / c, 0.0, 1.0);
    float yt = 5.0*t*c*(0.2969*sqrt(xc) - 0.1260*xc - 0.3516*xc*xc + 0.2843*xc*xc*xc - 0.1015*xc*xc*xc*xc);
    float dIn = abs(p.y) - yt;
    float dOut = max(-p.x, p.x - c);
    return max(dIn, dOut);
}
// Cuerpo de Ahmed (Ahmed, Ramm & Faltin 1984): caja con frontal redondeado y trasera inclinada 25°
float sdAhmed(vec3 p, float Lb)
{
    vec3 e = vec3(0.5*Lb, 0.276*0.5*Lb, 0.373*0.5*Lb);
    float rr = 0.096*Lb;
    vec3 q = abs(p) - (e - vec3(rr));
    float box = length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - rr;
    // plano inclinado 25° en la parte trasera superior
    float s = radians(25.0);
    vec2 n = vec2(sin(s), cos(s));
    float slant = dot(p.xy - vec2(e.x - 0.2*Lb, e.y), n);
    return max(box, slant);
}
float collisionSDF(in vec3 wsP, in float time, in vec3 L, in float dL)
{
    vec3 C = vec3(0.3*L.x, 0.5*L.y, 0.5*L.z);
    float D = tamano * L.y;
    vec3 p = wsP - C;
    float m = floor(modelo + 0.5);
    float body;
    if (m < 0.5)      body = length(p) - 0.5*D;
    else if (m < 1.5) body = length(p.xy) - 0.5*D;
    else if (m < 2.5) {
        float a = radians(angulo_ataque);
        vec2 q = vec2(cos(a)*p.x - sin(a)*p.y, sin(a)*p.x + cos(a)*p.y);
        body = sdNACA(q + vec2(0.5*2.5*D, 0.0), 2.5*D, 0.12);
    }
    else if (m < 3.5) body = sdBoxW(p, vec3(0.0), vec3(0.5*D));
    else              body = sdAhmed(p + vec3(0.0, 0.35*D, 0.0), 2.4*D);
    return body;
}
`,
  render: BLACKBODY + `
vec3 temperatureToEmission(in vec4 T) { return vec3(0.0); }
void mediumRemap(inout vec3 medium, inout vec3 mediumAlbedo) {}
`
};

function defaultsFromCommon(common) {
  const out = {};
  for (const line of common.split(/\r?\n/)) {
    const m = line.match(/^\s*uniform\s+(float|vec3)\s+(\w+)\s*;\s*\/\/\s*(\{.*\})/);
    if (!m) continue;
    try { const spec = JSON.parse(m[3]); out[spec.name] = spec.default; } catch (e) { /* comentario no JSON */ }
  }
  return out;
}

function state({ programs, sim, solver, renderer, camera }) {
  return {
    RENDERER_STATE: { ...RENDER_BASE, ...renderer },
    SOLVER_STATE: { timestep: 1, NprojSteps: 24, vorticity_scale: 0.25, max_timesteps: 100000, expansion: 0, ...solver },
    SIMULATION_STATE: { ...defaultsFromCommon(programs.common), ...(sim || {}) },
    CAMERA_STATE: camera,
    GUI_STATE: { visible: false },
    EDITOR_STATE: {
      common_glsl: programs.common, initial_glsl: programs.initial, inject_glsl: programs.inject,
      influence_glsl: programs.influence, collide_glsl: programs.collide, render_glsl: programs.render
    }
  };
}

// Resolución de la retícula según el nivel gráfico detectado/seleccionado
const GRIDS = {
  fire:    { bajo: [56, 112, 56], medio: [80, 160, 80], alto: [112, 224, 112], ultra: [144, 288, 144] },
  tornado: { bajo: [64, 96, 64], medio: [96, 128, 96], alto: [128, 176, 128], ultra: [160, 224, 160] },
  wind:    { bajo: [128, 56, 40], medio: [192, 80, 56], alto: [256, 112, 72], ultra: [320, 144, 96] }
};
// Iteraciones de Jacobi de la proyección de presión según el nivel
const JACOBI = { bajo: 12, medio: 16, alto: 24, ultra: 32 };
const RAYMARCH = { bajo: 32, medio: 48, alto: 72, ultra: 110 };

export function volumetricState(id, tier = 'medio') {
  const [Nx, Ny, Nz] = GRIDS[id][tier] || GRIDS[id].medio;
  const cam = (pos, tar) => ({ pos, tar, near: 1, far: 20000 });
  const J = JACOBI[tier] || 16;
  const r = { Nraymarch: RAYMARCH[tier] || 48, max_spp: tier === 'bajo' ? 8 : 32 };
  if (id === 'fire') return state({ programs: FIRE, solver: { Nx, Ny, Nz, NprojSteps: J, vorticity_scale: 0.2, expansion: 0.002 },
    renderer: { ...r, exposure: 1.5, extinctionScale: 0.6, emissionScale: 1.0, anisotropy: 0.4, sunPower: 0.4, colliderDiffuse: [0.2, 0.22, 0.26] },
    camera: cam([Nx * 0.5 + Nx * 1.45, Ny * 0.52, Nz * 0.5 + Nz * 1.3], [Nx * 0.5, Ny * 0.42, Nz * 0.5]) });
  if (id === 'tornado') return state({ programs: TORNADO, solver: { Nx, Ny, Nz, NprojSteps: J, vorticity_scale: 0.12 },
    renderer: { ...r, exposure: 1.9, extinctionScale: 0.9, anisotropy: 0.55, sunPower: 0.9, sunLatitude: 50 },
    camera: cam([Nx * 0.5 + Nx * 1.5, Ny * 0.6, Nz * 0.5 + Nz * 1.35], [Nx * 0.5, Ny * 0.45, Nz * 0.5]) });
  if (id === 'wind') return state({ programs: WIND, solver: { Nx, Ny, Nz, NprojSteps: J, vorticity_scale: 0.08 },
    renderer: { ...r, exposure: 2.1, extinctionScale: 0.15, anisotropy: 0.3, sunPower: 1.0, sunLatitude: 70, colliderDiffuse: [0.75, 0.2, 0.15] },
    camera: cam([Nx * 0.45, Ny * 0.5 + Ny * 0.25, Nz * 0.5 + Nx * 0.95], [Nx * 0.45, Ny * 0.5, Nz * 0.5]) });
  throw new Error('Escena volumétrica desconocida: ' + id);
}

export const PROGRAM_NAMES = ['common', 'initial', 'inject', 'influence', 'collide', 'render'];
export const PROGRAM_LABELS = { common: 'Común', initial: 'Inicial', inject: 'Inyección', influence: 'Fuerzas', collide: 'Colisión (SDF)', render: 'Render' };

// GLSL ES solo admite ASCII de forma fiable: se translitera cualquier carácter
// no ASCII (acentos, símbolos griegos, superíndices) antes de compilar.
const SYMBOLS = { 'Γ': 'Gamma', 'θ': 'theta', 'ρ': 'rho', 'β': 'beta', 'α': 'alpha', '∝': '~', '²': '^2', '³': '^3', '⁴': '^4',
  '·': '*', '≈': '~', 'ŷ': 'y', '√': 'sqrt', '₀': '0', '→': '->', '←': '<-', '−': '-', '×': 'x', '∞': 'inf', '°': 'deg', '…': '...', '—': '-', '–': '-', '“': '"', '”': '"', '’': "'", '‖': '|', 'μ': 'mu', 'π': 'pi', 'ε': 'eps', 'λ': 'lambda', 'σ': 'sigma', 'Δ': 'Delta', '∇': 'grad', '≥': '>=', '≤': '<=' };
export function sanitizeGLSL(src) {
  return String(src).replace(/[^\x00-\x7F]/g, ch => {
    if (SYMBOLS[ch] !== undefined) return SYMBOLS[ch];
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return /^[\x00-\x7F]+$/.test(base) ? base : '?';
  });
}
for (const P of [FIRE, TORNADO, WIND]) for (const k of Object.keys(P)) P[k] = sanitizeGLSL(P[k]);

export const UNIFORM_LABELS = {
  gravedad: 'Gravedad relativa g/g₀', flotabilidad: 'Coeficiente de flotabilidad β', peso_humo: 'Peso del hollín α',
  caudal_combustible: 'Caudal de combustible', velocidad_salida: 'Velocidad de salida del gas', radio_quemador: 'Radio del quemador',
  temp_ignicion: 'Temperatura de ignición', velocidad_reaccion: 'Velocidad de reacción', calor_combustion: 'Calor de combustión',
  enfriamiento: 'Retención térmica por paso', hollin: 'Producción de hollín (humo)', viento: 'Viento lateral', obstaculo: 'Radio del obstáculo (0 = ninguno)',
  humo_absorcion: 'Absorción del humo (RGB)', humo_dispersion: 'Dispersión del humo (RGB)', TtoKelvin: 'Escala temperatura → Kelvin',
  circulacion: 'Circulación periférica Γ', extraccion: 'Velocidad de extracción superior', radio_extraccion: 'Radio de la salida superior',
  altura_entrada: 'Altura de la entrada de aire', rotacion_meso: 'Rotación del mesociclón', umbral_polvo: 'Velocidad umbral de levantamiento', tasa_polvo: 'Tasa de levantamiento de polvo',
  polvo_absorcion: 'Absorción del polvo (RGB)', polvo_dispersion: 'Dispersión del polvo (RGB)',
  velocidad: 'Velocidad de la corriente U∞', modelo: 'Modelo (0 esfera · 1 cilindro · 2 NACA 0012 · 3 cubo · 4 Ahmed)', tamano: 'Tamaño del modelo',
  angulo_ataque: 'Ángulo de ataque (°)', separacion_humo: 'Separación de líneas de humo', densidad_humo: 'Densidad del humo trazador',
  turbulencia: 'Intensidad de turbulencia de entrada', humo_color: 'Color del humo trazador'
};
