(function(){const t=document.createElement("link").relList;if(t&&t.supports&&t.supports("modulepreload"))return;for(const r of document.querySelectorAll('link[rel="modulepreload"]'))i(r);new MutationObserver(r=>{for(const a of r)if(a.type==="childList")for(const s of a.addedNodes)s.tagName==="LINK"&&s.rel==="modulepreload"&&i(s)}).observe(document,{childList:!0,subtree:!0});function n(r){const a={};return r.integrity&&(a.integrity=r.integrity),r.referrerPolicy&&(a.referrerPolicy=r.referrerPolicy),r.crossOrigin==="use-credentials"?a.credentials="include":r.crossOrigin==="anonymous"?a.credentials="omit":a.credentials="same-origin",a}function i(r){if(r.ep)return;r.ep=!0;const a=n(r);fetch(r.href,a)}})();const le={version:"jh-cie1931-d65-v1",atlasWidth:2048,atlasHeight:384,curveWidth:128,curveHeight:2,lambdaMin:360,lambdaMax:830,cieYIntegral:106.85702892807676,xyzToRGB:[[3.2401742558155275,-1.5370057367330066,-.4984883470485426],[-.9692738386733962,1.8760259581276126,.04155635229538314],[.055653158206683866,-.20406158009117398,1.0574100059269926]],sha256:{"coefficients.bin":"a753491b81547d3f033a5fc91c523a21079ac43a7d2360c9258eb0912823748b","curves.bin":"86f1739e08f078a4665a7bc64a8b9fb0bf261c592f2696dd73af0a32ee52650e"}},oi=[2**-60,2**18];function Bs(e){const t=Math.fround(e),n=2**-20,i=1+n,r=1-n,a=4*t*i*i*i*i*i/(r*r),s=new Float32Array([a]);return new Uint32Array(s.buffer)[0]++,{ceiling:t,majorant:s[0]}}const qs=""+new URL("coefficients-CDU7YKOo.bin",import.meta.url).href,zs=""+new URL("curves-BRR7cjkN.bin",import.meta.url).href,sa=[{id:`${le.version}-coefficients`,url:qs,width:le.atlasWidth,height:le.atlasHeight,sha256:le.sha256["coefficients.bin"]},{id:`${le.version}-curves`,url:zs,width:le.curveWidth,height:le.curveHeight,sha256:le.sha256["curves.bin"]}],js=`#define Spectrum vec4
#define Radiance Spectrum
#define SPECTRUM_N 4
struct Wavelengths { vec4 lambda; };
struct WavelengthSample { Wavelengths wl; vec4 pdf; };
`,Gs=`WavelengthSample wavelengths_sample() {
    float u = random();
    WavelengthSample camera_sample;
    for (int i = 0; i < 4; ++i) {
        float lambda = wavelength_from_cdf(fract(u + 0.25 * float(i)));
        camera_sample.wl.lambda[i] = lambda;
        camera_sample.pdf[i] = wavelength_pdf(lambda);
    }
    return camera_sample;
}

// The hero wavelength: lane 0. A path that must follow one wavelength (through dispersive glass)
// follows this one.
float wavelengths_hero(Wavelengths wl) {
    return wl.lambda.x;
}

// A throughput collapsed to the hero lane. The film averages the lanes,
// (1/N) sum_i S(lambda_i) L_i / p(lambda_i). The lanes' joint distribution is unchanged by a cyclic
// relabelling, so when the path so far treats the lanes alike, the hero lane alone times N has
// the same expectation (spectra/cauchy/README.md, "Why the compensation is valid here").
Spectrum spectrum_collapse_to_hero(Spectrum s) {
    return s * vec4(float(SPECTRUM_N), 0.0, 0.0, 0.0);
}

// Each lane uses its original camera wavelength and its own marginal density.
vec3 color_to_pixel(vec2 film, Direction ray_dir, Radiance L, WavelengthSample camera_sample) {
    vec3 pixel = vec3(0.0);
    for (int i = 0; i < 4; ++i) {
        pixel += sensor_response(camera_sample.wl.lambda[i], film, ray_dir) * (L[i] / camera_sample.pdf[i]);
    }
    return 0.25 * pixel;
}
`,Us=`// Row zero stores linearly interpolated CIE XYZ and luminance-normalized D65.
vec4 spectral_curves(float lambda) {
    float x = (lambda - 360.0) / 5.0;
    int i = min(int(x), 93);
    return mix(texelFetch(u_spectralCurves, ivec2(i, 0), 0),
               texelFetch(u_spectralCurves, ivec2(i + 1, 0), 0), x - float(i));
}

vec3 spectral_node(int channel, int x, int y, int z) {
    int index = ((channel * 64 + z) * 64 + y) * 64 + x;
    return texelFetch(u_spectralCoefficients, ivec2(index % 2048, index / 2048), 0).xyz;
}

// Largest-channel ties choose the first channel, identically on CPU and GPU.
vec3 spectral_coefficients(vec3 rgb) {
    int channel = rgb.x >= rgb.y && rgb.x >= rgb.z ? 0 : (rgb.y >= rgb.z ? 1 : 2);
    float z = rgb[channel];
    // Divide before scaling: 63/z would overflow for tiny z.
    vec2 xy = vec2(rgb[(channel + 1) % 3], rgb[(channel + 2) % 3]) / z * 63.0;
    ivec2 cell = min(ivec2(xy), ivec2(62));
    vec2 f = xy - vec2(cell);
    int lo = 0, hi = 63;
    for (int step = 0; step < 6; ++step) {
        int mid = (lo + hi) / 2;
        if (texelFetch(u_spectralCurves, ivec2(mid, 1), 0).x <= z) lo = mid;
        else hi = mid;
    }
    float z0 = texelFetch(u_spectralCurves, ivec2(lo, 1), 0).x;
    float z1 = texelFetch(u_spectralCurves, ivec2(lo + 1, 1), 0).x;
    float fz = (z - z0) / (z1 - z0);
    vec3 a = mix(mix(spectral_node(channel, cell.x, cell.y, lo), spectral_node(channel, cell.x + 1, cell.y, lo), f.x),
                 mix(spectral_node(channel, cell.x, cell.y + 1, lo), spectral_node(channel, cell.x + 1, cell.y + 1, lo), f.x), f.y);
    vec3 b = mix(mix(spectral_node(channel, cell.x, cell.y, lo + 1), spectral_node(channel, cell.x + 1, cell.y, lo + 1), f.x),
                 mix(spectral_node(channel, cell.x, cell.y + 1, lo + 1), spectral_node(channel, cell.x + 1, cell.y + 1, lo + 1), f.x), f.y);
    return mix(a, b, fz);
}

Spectrum spectral_bounded(vec3 rgb, Wavelengths wl) {
    // Exact grey includes black and white, without infinite inverse-sigmoid coefficients.
    if (rgb.x == rgb.y && rgb.y == rgb.z) return Spectrum(rgb.x);
    vec3 c = spectral_coefficients(rgb);
    vec4 t = (wl.lambda - 360.0) / 470.0;
    vec4 p = (c.x * t + c.y) * t + c.z;
    // Enforce the sigmoid's mathematical range after floating-point evaluation.
    return clamp(0.5 + 0.5 * p / sqrt(1.0 + p * p), 0.0, 1.0);
}

Spectrum color_lift_reflectance(vec3 rgb, Wavelengths wl) {
    return spectral_bounded(rgb, wl);
}
Spectrum color_lift_coefficient(vec3 rgb, Wavelengths wl) {
    float scale = 2.0 * max(rgb.x, max(rgb.y, rgb.z));
    if (scale == 0.0) return SPECTRUM_ZERO;
    return scale * spectral_bounded(rgb / scale, wl);
}
Spectrum color_lift_emission(vec3 rgb, Wavelengths wl) {
    vec4 d65;
    for (int i = 0; i < 4; ++i) d65[i] = spectral_curves(wl.lambda[i]).w;
    return color_lift_coefficient(rgb, wl) * d65;
}
`,Hs=`float wavelength_from_cdf(float u) { return 360.0 + 470.0 * u; }
float wavelength_pdf(float lambda) { return 1.0 / 470.0; }
`,Ws=`// Truncated sech-squared density on [360,830] nm, sampled by its exact inverse CDF.
// The endpoint tanh values normalize the density on the same finite interval.
float wavelength_from_cdf(float u) {
    float a = tanh(0.0072 * (360.0 - 538.0));
    float b = tanh(0.0072 * (830.0 - 538.0));
    return 538.0 + atanh(mix(a, b, u)) / 0.0072;
}
float wavelength_pdf(float lambda) {
    float a = tanh(0.0072 * (360.0 - 538.0));
    float b = tanh(0.0072 * (830.0 - 538.0));
    float c = cosh(0.0072 * (lambda - 538.0));
    return 0.0072 / ((b - a) * c * c);
}
`,Vs={id:"spectral",version:le.version,defaultSensor:"cie1931",typesGLSL:js,glsl:Gs,supportGLSL:Us,mediumBound:Bs,wavelengthSamplers:{uniform:Hs,visible:Ws},defaultWavelengthSampler:"visible",textures:["u_spectralCoefficients","u_spectralCurves"].map((e,t)=>({name:e,source:`extern:${sa[t].id}`,precision:"highp"}))},Xs=`#define Spectrum vec3
#define Radiance Spectrum
#define SPECTRUM_N 3

// RGB has no wavelength coordinate or sampling density. Initialized placeholders
// let the film boundary use the same camera-sample contract as spectral transport.
struct Wavelengths { float unused; };
struct WavelengthSample { Wavelengths wl; float pdf; };
`,Ks=`// RGB camera samples consume no random dimension.
WavelengthSample wavelengths_sample() {
    return WavelengthSample(Wavelengths(0.0), 1.0);
}

// Transport is already expressed in the film's linear-sRGB coordinates.
vec3 color_to_pixel(vec2 film, Direction ray_dir, Radiance L, WavelengthSample camera_sample) {
    return sensor_response(film, ray_dir) * L;
}

// Authored linear RGB already is the transport representation in this model.
Spectrum color_lift_reflectance(vec3 rgb, Wavelengths wl) { return rgb; }
Spectrum color_lift_coefficient(vec3 rgb, Wavelengths wl) { return rgb; }
Spectrum color_lift_emission(vec3 rgb, Wavelengths wl) { return rgb; }
`,Ys={id:"rgb",defaultSensor:"ideal",mediumBound:e=>({ceiling:e,majorant:e}),typesGLSL:Xs,glsl:Ks},rt={rgb:Ys,spectral:Vs};function oa(e,t){return e.wavelengthSamplers?t??e.defaultWavelengthSampler:void 0}const Qs=new Map(sa.map(e=>[e.id,e]));class Zs{data=new Map;async upload(t,n){const i=new Set(t.flatMap(r=>r.pipeline.passes.flatMap(a=>Object.values(a.inputs?.textures??{}).filter(s=>s.startsWith("extern:")).map(s=>s.slice(7)))));for(const r of i){const a=Qs.get(r);if(!a)continue;let s=this.data.get(r);if(!s){const o=await fetch(a.url).catch(c=>{throw new Error(`Built-in asset '${r}' failed to load`,{cause:c})});if(!o.ok)throw new Error(`Built-in asset '${r}' failed to load: HTTP ${o.status}`);const l=await o.arrayBuffer();if(l.byteLength!==a.width*a.height*16)throw new Error(`Built-in asset '${r}' has the wrong byte length`);if(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",l)),c=>c.toString(16).padStart(2,"0")).join("")!==a.sha256)throw new Error(`Built-in asset '${r}' checksum mismatch`);s=new Float32Array(l),this.data.set(r,s)}n.registerDataTexture(r,s,a.width,a.height)}}}function U(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)&&"param"in e}const Js=["param","default","min","max"];function Ln(e,t){const n=Object.keys(e).filter(i=>!t.includes(i));return n.length===0?null:`${n.length===1?"an unknown key":"unknown keys"} ${n.map(i=>`'${i}'`).join(", ")} (its keys: ${t.join(", ")})`}function eo(e){const t=[];(typeof e.param!="string"||e.param.trim()==="")&&t.push("parameter path must be a non-empty string"),e.default===void 0&&t.push(`{param: '${String(e.param)}'} needs a default — the value the render starts with`);const n=i=>typeof i=="number"&&Number.isFinite(i);return n(e.min)&&n(e.max)&&e.min>e.max&&t.push("parameter min must be <= max"),t}function G(e){if(!Number.isFinite(e))throw new Error(`GLSL format: cannot format non-finite number: ${e}`);const t=e.toString();return t.includes("e")||t.includes("E")?e.toExponential():t.includes(".")?t:t+".0"}function ne(e){return`vec3(${G(e[0])}, ${G(e[1])}, ${G(e[2])})`}function or(e){return`vec4(${G(e[0])}, ${G(e[1])}, ${G(e[2])}, ${G(e[3])})`}function to(e){return typeof e=="number"?`vec3(${G(e)})`:ne(e)}function Be(e){if(e.length!==9)throw new Error(`GLSL format: mat3 needs 9 numbers, got ${e.length}`);return`mat3(${e.map(G).join(", ")})`}function ot(e){return"u_"+e.replace(/\./g,"_")}const no={id:"rgb",label:"RGB",is:e=>!0,roles:["reflectance","coefficient","emission","index"],liveParams:e=>U(e)?[e.param]:[],toRGB(e,t,n){const i=U(e)?n[e.param]??e.default:e;return typeof i=="number"?[i,i,i]:i},constantNonzero:e=>typeof e=="number"?e>0:Array.isArray(e)?e.some(t=>typeof t=="number"&&t>0):!1,mayBeNonzero:e=>e===void 0?!1:typeof e=="number"?e>0:Array.isArray(e)?e.some(t=>t>0):!0,dispersive:()=>!1,emit(e,t){return t.role==="index"?t.bind(e,G):t.lift(t.bind(e,to))}},It=[[.00012989999959245324,3916999958164524e-21,.0006061000167392194],[.00023210000654216856,6965000011405209e-21,.0010860000038519502],[.00041489998693577945,12389999938022811e-21,.0019460000330582261],[.0007416000007651746,22019999960321002e-21,.0034860000014305115],[.0013680000556632876,3899999865097925e-20,.006450001150369644],[.0022360000293701887,6399999983841553e-20,.010549990460276604],[.004242999944835901,.00011999999696854502,.020050009712576866],[.0076500000432133675,.00021699999342672527,.03621000051498413],[.014310000464320183,.00039599998854100704,.0678500086069107],[.023189999163150787,.0006399999838322401,.11020000278949738],[.04351000115275383,.0012100000167265534,.20739999413490295],[.07762999832630157,.0021800000686198473,.37130001187324524],[.13437999784946442,.004000000189989805,.6456000208854675],[.21477000415325165,.007300000172108412,1.0390501022338867],[.2838999927043915,.011599999852478504,1.385599970817566],[.32850000262260437,.016839999705553055,1.6229599714279175],[.34828001260757446,.023000000044703484,1.747059941291809],[.3480600118637085,.02979999966919422,1.7826000452041626],[.3361999988555908,.03799999877810478,1.7721099853515625],[.31869998574256897,.04800000041723251,1.7440999746322632],[.290800005197525,.05999999865889549,1.6691999435424805],[.25110000371932983,.0738999992609024,1.5281000137329102],[.195360004901886,.09098000079393387,1.2876399755477905],[.1421000063419342,.11259999871253967,1.0419000387191772],[.09564000368118286,.13901999592781067,.812950074672699],[.057950008660554886,.16930000483989716,.6161999702453613],[.032010000199079514,.20802000164985657,.46518000960350037],[.014700000174343586,.25859999656677246,.353300005197525],[.004900000058114529,.3230000138282776,.2720000147819519],[.002400000113993883,.4072999954223633,.21230000257492065],[.00930000003427267,.503000020980835,.1581999957561493],[.029100000858306885,.6082000136375427,.11169999837875366],[.06327000260353088,.7099999785423279,.078249990940094],[.1096000000834465,.7932000160217285,.0572500117123127],[.1655000001192093,.8619999885559082,.042160000652074814],[.2257498949766159,.914850115776062,.029839999973773956],[.2903999984264374,.9539999961853027,.0203000009059906],[.3596999943256378,.9803000092506409,.013399999588727951],[.4334498941898346,.9949501156806946,.008749999105930328],[.5120500922203064,1,.005749999079853296],[.5945000052452087,.9950000047683716,.0038999998942017555],[.6783999800682068,.978600025177002,.002749999053776264],[.7620999813079834,.9520000219345093,.002099999925121665],[.8424999713897705,.9154000282287598,.0017999999690800905],[.9162999987602234,.8700000047683716,.0016500010387971997],[.978600025177002,.8162999749183655,.00139999995008111],[1.0262999534606934,.7570000290870667,.0010999999940395355],[1.0566999912261963,.6948999762535095,.0010000000474974513],[1.0621999502182007,.6309999823570251,.0007999999797903001],[1.0456000566482544,.5667999982833862,.0006000000284984708],[1.0025999546051025,.503000020980835,.00033999999868683517],[.9383999705314636,.44119998812675476,.00023999999393709004],[.8544499278068542,.38100001215934753,.0001900000061141327],[.7513999938964844,.32100000977516174,9999999747378752e-20],[.6424000263214111,.26499998569488525,49999991460936144e-21],[.5418999791145325,.21699999272823334,29999999242136255e-21],[.4478999972343445,.17499999701976776,19999999494757503e-21],[.36079999804496765,.13819999992847443,9999999747378752e-21],[.28349998593330383,.10700000077486038,0],[.21870000660419464,.08160000294446945,0],[.164900004863739,.061000000685453415,0],[.12120000272989273,.04458000138401985,0],[.08739999681711197,.03200000151991844,0],[.06360000371932983,.02319999970495701,0],[.04676999896764755,.017000000923871994,0],[.03290000185370445,.011920000426471233,0],[.022700000554323196,.008209999650716782,0],[.01583999954164028,.0057230000384151936,0],[.011359159834682941,.004102000035345554,0],[.00811091624200344,.00292899995110929,0],[.005790345836430788,.0020910000894218683,0],[.0041094571352005005,.001484000007621944,0],[.0028993270825594664,.0010470000561326742,0],[.002049189992249012,.0007399999885819852,0],[.0014399710344150662,.0005200000014156103,0],[.0009999492904171348,.000361100013833493,0],[.0006900785956531763,.00024920000578276813,0],[.0004760212905239314,.00017189999925903976,0],[.0003323011042084545,.00011999999696854502,0],[.0002348261041333899,8479999814881012e-20,0],[.00016615049389656633,5999999848427251e-20,0],[.00011741300113499165,4239999907440506e-20,0],[8307526877615601e-20,29999999242136255e-21,0],[5870651875738986e-20,2119999953720253e-20,0],[41509938455419615e-21,14989999726822134e-21,0],[2935325937869493e-20,10599999768601265e-21,0],[20673829567385837e-21,7465700036846101e-21,0],[14559769624611363e-21,5257799784885719e-21,0],[10253979780827649e-21,37028999031463172e-22,0],[7221456144179683e-21,26078000701090787e-22,0],[5085867996967863e-21,18365999494562857e-22,0],[3581651981221512e-21,12934000324094086e-22,0],[2522524937376147e-21,9109299980991636e-22,0],[1776508952389122e-21,6415299935724761e-22,0],[12511410432125558e-22,4518099956385413e-22,0]],io=`// Planck radiance relative to 550 nm, in the authored 1000–40000 K domain.
// q = hc/(k*T) in nm. CPU normalization uses the fixed CIE reference observer;
// the active sensor measures this positive spectrum only when accumulating film.
Spectrum blackbody_emission(float kelvin, float normalization, Wavelengths wl) {
    float q = 14387768.775039338 / kelvin;
    vec4 ratio = vec4(550.0) / wl.lambda;
    vec4 ratio2 = ratio * ratio;
    return normalization * (exp(q / 550.0) - 1.0)
        * ratio2 * ratio2 * ratio / (exp(vec4(q) / wl.lambda) - 1.0);
}
`,li=[1e3,4e4],lr=662607015e-42*299792458/1380649e-29*1e9;function ro(e,t){return(550/e)**5*Math.expm1(lr/(550*t))/Math.expm1(lr/(e*t))}function Pn(e){const t=[0,0,0];for(let r=0;r<It.length-1;r++)for(let a=0;a<=10;a++){const s=a/10,o=360+5*(r+s),u=.5/3*(a===0||a===10?1:a%2?4:2)*ro(o,e)/le.cieYIntegral;for(let c=0;c<3;c++){const d=It[r][c]*(1-s)+It[r+1][c]*s;t[c]+=u*d}}const n=le.xyzToRGB.map(r=>r.reduce((a,s,o)=>a+s*t[o],0)),i=1/t[1];return{rgb:n.map(r=>r*i),normalization:i}}function ao(e,t=1){return Pn(e).rgb.map(n=>n*t)}function so(e){return typeof e=="object"&&e!==null&&"blackbody"in e}function ci(e){const t=e.blackbody;return typeof t=="object"&&t!==null&&!Array.isArray(t)?t:void 0}function la(e){return`${ot(e.param)}_blackbody`}function oo(e,t){const{kelvin:n,scale:i=1}=e.blackbody,r=t.bind(i,G);if(U(n)){const a=la(n);return`(${r} * blackbody_emission(${a}.x, ${a}.y, ${t.wl}))`}return`(${r} * blackbody_emission(${G(n)}, ${G(Pn(n).normalization)}, ${t.wl}))`}const lo={id:"blackbody",label:"blackbody",is:so,roles:["emission"],liveParams(e){const{kelvin:t,scale:n}=ci(e)??{};return[...U(t)?[t.param]:[],...U(n)?[n.param]:[]]},fields:{kelvin:{domain:{kind:"closed-interval",min:li[0],max:li[1]},slider:!0},scale:{domain:{kind:"nonnegative"},slider:!0,optional:!0}},toRGB(e,t,n){const{kelvin:i,scale:r}=e.blackbody;return ao(U(i)?n[i.param]??i.default:i,r===void 0?1:U(r)?n[r.param]??r.default:r)},constantNonzero(e){const{kelvin:t,scale:n}=ci(e)??{};return typeof t=="number"&&(n===void 0||typeof n=="number"&&n>0)},mayBeNonzero(e){const{scale:t}=ci(e)??{};return t===void 0||U(t)||typeof t=="number"&&t>0},glsl:{origin:"components/color/spectra/blackbody/blackbody.glsl",source:io},dispersive:()=>!1,emit:oo,mint(e,t){const{kelvin:n,scale:i=1}=e.blackbody;if(U(n)){const r=la(n);if(!t.seen.has(r)){t.seen.add(r);const a=o=>[o,Pn(o).normalization];t.uniforms.push({name:r,type:"vec2",parameterPath:n.param,default:a(n.default),compute:o=>a(o[n.param]??n.default)});const s=n.param.split(".");t.parameters[n.param]={type:"float",default:n.default,name:"Kelvin",unit:"K",group:s.length>1?s[0]:void 0,triggersReset:!0,range:[n.min??li[0],n.max??Math.max(12e3,n.default)]}}}t.mint(i,"float","float",!0)},packed:{code:1,header(e){const{kelvin:t,scale:n=1}=e.blackbody;if(U(t)||U(n))throw new Error("light table requires constant blackbody dials");return[t,n*Pn(t).normalization]},read:(e,t)=>`blackbody_emission(${e}.z, ${e}.w, ${t})`}},Mn=587.5618,co=`// Coefficients use micrometres; wavelength carriers use nanometres.
float cauchy_index(vec3 coefficients, float lambdaNM) {
    float inv2 = 1e6 / (lambdaNM * lambdaNM);
    return coefficients.x + inv2 * (coefficients.y + inv2 * coefficients.z);
}
`;function uo(e){return typeof e=="object"&&e!==null&&"cauchy"in e}function cr(e,t){const[n,i,r=0]=e.cauchy,a=(1e3/t)**2;return n+a*(i+a*r)}const ca={id:"cauchy",label:"Cauchy",is:uo,roles:["index"],liveParams:()=>[],validate(e,t,n){const i=e.cauchy;(!Array.isArray(i)||i.length<2||i.length>3||i.some(r=>typeof r!="number"||!Number.isFinite(r))||!(i[0]>0)||i.slice(1).some(r=>r<0))&&n(`${t}: Cauchy requires constant [A, B, C?], with finite A > 0 and B, C >= 0 (micrometre units)`)},toRGB:e=>cr(e,Mn),constantNonzero:()=>!1,mayBeNonzero:()=>!1,glsl:{origin:"components/color/spectra/cauchy/cauchy.glsl",source:co},dispersive:e=>e.cauchy[1]!==0||(e.cauchy[2]??0)!==0,emit(e,t){if(!ca.dispersive(e))return G(cr(e,Mn));const[n,i,r=0]=e.cauchy;return`cauchy_index(${ne([n,i,r])}, wavelengths_hero(${t.wl}))`}},ho=`// B is dimensionless; C is in micrometres². The carrier is in nm.
float sellmeier_index(vec3 B, vec3 C, float lambdaNM) {
    float lambda2 = (lambdaNM * 0.001) * (lambdaNM * 0.001);
    vec3 terms = B * lambda2 / (vec3(lambda2) - C);
    return sqrt(1.0 + terms.x + terms.y + terms.z);
}
`;function mo(e){return typeof e=="object"&&e!==null&&"sellmeier"in e}function hn(e,t){const{B:n,C:i}=e.sellmeier,r=(t/1e3)**2;return Math.sqrt(1+n.reduce((a,s,o)=>a+s*r/(r-i[o]),0))}const da={id:"sellmeier",label:"Sellmeier",is:mo,roles:["index"],liveParams:()=>[],fields:{B:{domain:{kind:"nonnegative"},triple:!0},C:{domain:{kind:"nonnegative"},triple:!0}},validate(e,t,n){const i=(le.lambdaMin/1e3)**2,r=(le.lambdaMax/1e3)**2;if(e.sellmeier.C.some(a=>a>=i&&a<=r))n(`${t}: Sellmeier poles must lie outside ${le.lambdaMin}–${le.lambdaMax} nm`);else{const a=hn(e,le.lambdaMax),s=hn(e,le.lambdaMin);(!(a>0)||!Number.isFinite(s))&&n(`${t}: Sellmeier must give finite positive n² throughout the spectral interval`)}},toRGB:e=>hn(e,Mn),constantNonzero:()=>!1,mayBeNonzero:()=>!1,glsl:{origin:"components/color/spectra/sellmeier/sellmeier.glsl",source:ho},dispersive:e=>e.sellmeier.B.some((t,n)=>t!==0&&e.sellmeier.C[n]!==0),emit(e,t){if(!da.dispersive(e))return G(hn(e,Mn));const{B:n,C:i}=e.sellmeier;return`sellmeier_index(${ne(n)}, ${ne(i)}, wavelengths_hero(${t.wl}))`}},dr=[.4716280996799469,.499188631772995,.5267491340637207,.5160622596740723,.5053754448890686,.5290011763572693,.5526279211044312,.694741427898407,.836855947971344,.881001889705658,.9251488447189331,.9349872469902039,.9448257088661194,.9106981158256531,.8765715956687927,.9685070514678955,1.0604435205459595,1.1218363046646118,1.1832391023635864,1.1873043775558472,1.1913695335388184,1.1764435768127441,1.1615276336669922,1.1668974161148071,1.1722670793533325,1.1363072395324707,1.1003472805023193,1.1030877828598022,1.1058382987976074,1.0979911088943481,1.0901437997817993,1.0749144554138184,1.0596851110458374,1.0743380784988403,1.0890010595321655,1.0723963975906372,1.0557917356491089,1.053971529006958,1.0521613359451294,1.0317038297653198,1.0112463235855103,.9927112460136414,.9741761088371277,.9714143872261047,.9686526656150818,.9327412843704224,.8968299031257629,.9035071730613708,.9101844429969788,.9081255197525024,.9060676693916321,.8964588046073914,.8868499398231506,.8645509481430054,.8422529697418213,.8443290591239929,.8464051485061646,.8278366327285767,.8092681169509888,.8102176785469055,.8111672401428223,.8215992450714111,.83203125,.811838686466217,.7916461229324341,.7483496069908142,.7050541043281555,.7145992517471313,.7241443991661072,.7379974722862244,.7518515586853027,.6874098777770996,.6229681968688965,.664841890335083,.7067155838012695,.7330150604248047,.7593145370483398,.7011961936950684,.6430788636207581,.5562400817871094,.46940237283706665,.5724847912788391,.6755672097206116,.6582617163658142,.6409562826156616,.6456140875816345,.6502718925476074,.6257380247116089,.6012051701545715,.5633188486099243,.5254334807395935,.5531497597694397,.5808659791946411,.5953864455223083,.6099079847335815];function po(e){return typeof e=="object"&&e!==null&&"gaussian"in e}function fo(e,t){const{center:n,width:i,peak:r,floor:a=0}=e.gaussian,s=(t-n)/i;return a+(r-a)*Math.exp(-.5*s*s)}function go(e){const t=[0,0,0],n=[0,0,0],i=le.xyzToRGB;for(let r=0;r<It.length-1;r++)for(let a=0;a<=10;a++){const s=a/10,o=360+5*(r+s),l=.5/3*(a===0||a===10?1:a%2?4:2),u=(m,p)=>m*(1-s)+p*s,c=[0,1,2].map(m=>u(It[r][m],It[r+1][m])),d=l*u(dr[r],dr[r+1]),h=fo(e,o);for(let m=0;m<3;m++){const p=i[m][0]*c[0]+i[m][1]*c[1]+i[m][2]*c[2];t[m]+=h*d*p,n[m]+=d*p}}return[t[0]/n[0],t[1]/n[1],t[2]/n[2]]}const vo={id:"gaussian",label:"Gaussian",is:po,roles:["reflectance"],liveParams:()=>[],fields:{center:{},width:{domain:{kind:"positive"}},peak:{domain:{kind:"closed-interval",min:0,max:1}},floor:{domain:{kind:"closed-interval",min:0,max:1},optional:!0}},toRGB:e=>go(e),constantNonzero:()=>!1,mayBeNonzero:()=>!1,dispersive:()=>!1,emit(e,t){const{center:n,width:i,peak:r,floor:a=0}=e.gaussian,s=`(${t.wl}.lambda - ${G(n)})`;return`(Spectrum(${G(a)}) + ${G(r-a)} * exp(${G(-.5/(i*i))} * ${s} * ${s}))`}},ua=[ca,da,lo,vo],Bi=[...ua,no];function ge(e){return ua.find(t=>t.is(e))}function Ft(e){return Bi.find(t=>t.is(e))}function ha(e){const t=Bi.find(n=>n.id===e);if(t===void 0)throw new Error(`unknown spectrum kind '${e}'`);return t}function qi(e){return Ft(e).liveParams(e)}function ma(e){return qi(e).length>0}function nt(e){return Ft(e).constantNonzero(e)}function Bt(e){return Ft(e).mayBeNonzero(e)}function Kt(e,t,n={}){const i=Ft(e).toRGB(e,t,n);return t==="reflectance"?i.map(r=>Math.min(1,Math.max(0,r))):i}function zi(e,t={}){return Kt(e,"emission",t)}function _o(e){const t=ge(e)?.packed;return t?[t.code,...t.header(e)]:null}function pe(e){return"kind"in e&&e.kind==="mesh"}function Ee(e){return"kind"in e&&e.kind==="instanced"}function Ct(e){return!("kind"in e)}function re(e){return e!=null&&typeof e=="object"&&e.kind==="glsl"}const bo=["kind","source","params"];function qt(e){return re(e.sigma_a)||re(e.sigma_s)||re(e.emission)}function Ke(e){return Bt(e.emission)}function pa(e,t){return t==="full"&&ht(e)}function ht(e){return Bt(e.sigma_s)}function Ie(e){return e.ior!==void 0}function Nt(e,t){return Ie(e)?!1:qt(e)||Ke(e)&&t}function fa(e,t){return t&&!Nt(e,t)}const qe={medium:{sigma_a:"coefficient",sigma_s:"coefficient",emission:"emission",ior:"index"},sky:"emission",materialEmission:"emission"};function ga(e){return Object.hasOwn(qe.medium,e)?qe.medium[e]:void 0}const yo=["engine.","env.","debug.","renderer."],wo=["camera.position","camera.target","camera.frame"];function Lt(e,t){return e===void 0?t:re(e)||ge(e)?e:U(e)?typeof e.default=="number"?{...e,default:[e.default,e.default,e.default]}:e:typeof e=="number"?[e,e,e]:e}function wi(e,t){if(e===void 0)return t;if(re(e)||U(e)||typeof e=="number")return e;throw new Error("Scalar material property cannot be a vector")}const mt=[0,0,0,1],va={rotation:mt,translation:[0,0,0],scale:1};function xo(e,t){const[n,i,r,a]=e,[s,o,l,u]=t;return[a*s+n*u+i*l-r*o,a*o-n*l+i*u+r*s,a*l+n*o-i*s+r*u,a*u-n*s-i*o-r*l]}function _t(e){return[-e[0],-e[1],-e[2],e[3]]}function Yt(e){const t=Math.hypot(e[0],e[1],e[2],e[3]);return[e[0]/t,e[1]/t,e[2]/t,e[3]/t]}function xi(e,t){const n=Math.hypot(e[0],e[1],e[2]),i=t/2,r=Math.sin(i)/n;return[e[0]*r,e[1]*r,e[2]*r,Math.cos(i)]}function zt(e,t){const[n,i,r,a]=e,s=2*(i*t[2]-r*t[1]),o=2*(r*t[0]-n*t[2]),l=2*(n*t[1]-i*t[0]);return[t[0]+a*s+i*l-r*o,t[1]+a*o+r*s-n*l,t[2]+a*l+n*o-i*s]}function lt(e){const[t,n,i,r]=e,a=t+t,s=n+n,o=i+i,l=t*a,u=t*s,c=t*o,d=n*s,h=n*o,m=i*o,p=r*a,g=r*s,x=r*o;return[1-(d+m),u+x,c-g,u-x,1-(l+m),h+p,c+g,h-p,1-(l+d)]}function Qn(e,t){const n=zt(e.rotation,t);return[n[0]*e.scale+e.translation[0],n[1]*e.scale+e.translation[1],n[2]*e.scale+e.translation[2]]}function _a(e,t){return zt(e.rotation,t)}function Eo(e,t){const n=zt(e.rotation,t);return[n[0]*e.scale,n[1]*e.scale,n[2]*e.scale]}function So(e,t){const n=zt(e.rotation,t.translation);return{rotation:Yt(xo(e.rotation,t.rotation)),translation:[e.scale*n[0]+e.translation[0],e.scale*n[1]+e.translation[1],e.scale*n[2]+e.translation[2]],scale:e.scale*t.scale}}function To(e,t,n){return{rotation:Yt(t),translation:e,scale:n}}function Dn(e){const t=_t(e.rotation),n=zt(t,e.translation);return{q:t,ts:[-n[0],-n[1],-n[2],e.scale]}}function Te(e){if(e===void 0)return!1;if(mn(e.position)||mn(e.scale)||mn(e.rotation))return!0;const t=e.rotation;return t!==void 0&&!Array.isArray(t)&&typeof t=="object"&&mn(t.angle)}function mn(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)&&"param"in e}function ba(e){return Array.isArray(e)?"nonuniform":typeof e!="number"||!Number.isFinite(e)?"not-a-finite-number":e<=0?"not-positive":null}const Ro=1e-6;function ji(e){return!Array.isArray(e)||e.length!==4||e.some(t=>typeof t!="number"||!Number.isFinite(t))?"not-four-finite-numbers":Math.hypot(e[0],e[1],e[2],e[3])<Ro?"degenerate":null}const ya=1e-8;function Qt(e){if(e===void 0)return va;if(Te(e))throw new Error("similarityFromTransform: driven transform reached the constant lowering — classify with isDrivenTransform first");let t=mt;if(e.rotation!==void 0){const n=e.rotation;t=Array.isArray(n)?Yt(n):xi(n.axis,n.angle)}return To(e.position??[0,0,0],t,e.scale??1)}const it=1e-12;function Ue(e){return Math.abs(Math.abs(e[3])-1)<it&&Math.abs(e[0])<it&&Math.abs(e[1])<it&&Math.abs(e[2])<it}function wa(e){return Math.abs(e-1)<it}function Et(e){return Math.abs(e[0])<it&&Math.abs(e[1])<it&&Math.abs(e[2])<it}function Zn(e){return wa(e.scale)?Ue(e.rotation)?Et(e.translation)?"identity":"translation":"rigid":"similarity"}const ko=`// Sphere — one primitive, both backends' math (included wholesale when present, §2.12).
// The struct is the shape's record (house convention — MaterialProperties/MediumProperties
// pattern); call sites construct it from compile-time literals (constant placement) or
// s-scaled expressions (driven rigid frame, fable-transforms §6.1).
// Provides (struct GENERATED from descriptor rows — A1): sphere_sdf() (signed distance — also the analytic backend's
// containment query), sphere_intersect() (closed-form intersection), sphere_normal().

float sphere_sdf(vec3 p, Sphere sp) {
    return length(p - sp.center) - sp.radius;
}

// The roots of |oc + t·d|² = r² (d unit) in the robust form of Haines, Günther & Akenine-Möller,
// "Precision Improvements for Ray/Sphere Intersection" (Ray Tracing Gems, ch. 7, 2019): the
// discriminant from the perpendicular offset, r² − |oc − b·d|², instead of b² − c, and the
// near root as c/q instead of −b − √disc. b² − c subtracts two numbers of size |oc|², so for a
// sphere small against its distance it keeps few bits of r²: in f32 emulation at r/|oc| = 1e-3
// (an instance-cloud sphere seen from across the cloud) 1.6% of rays aimed near the sphere got
// the wrong hit/miss answer and hit points moved by up to 27% of r; at 2.5e-4, 36% (Sep 25
// 2026 audit). The perpendicular form loses only relative precision in |oc − b·d| ≈ r.
// q takes the sign that avoids cancellation; q = 0 only for a tangent ray through the origin.

// Nearest intersection strictly ahead of the ray (t > 0). direction is unit → a = 1.
// The FAR bound is the caller's job (t < hit.t for nearest-hit, t < maxDist for occlusion).
// The floor is 0, not an epsilon: self-intersection escape is OWNED by ray_spawn's
// provenance offset (hit.eps — impl-plan-epsilon-discipline), under which a spawned
// origin's re-root is strictly behind the ray, so a floor here would only delete real
// shallow hits (the measured slab-albedo J2 leak).
bool sphere_intersect(Ray ray, Sphere sp, out float t) {
    vec3 oc = ray.origin - sp.center;
    float b = dot(oc, ray.direction);
    vec3 perp = oc - b * ray.direction;
    float disc = sp.radius * sp.radius - dot(perp, perp);
    if (disc < 0.0) return false;
    float c = dot(oc, oc) - sp.radius * sp.radius;
    float q = (b >= 0.0) ? -b - sqrt(disc) : -b + sqrt(disc);
    if (q == 0.0) return false;
    float ta = q, tb = c / q;
    // Root selection by the INSIDE test (c < 0), never by a t-threshold: an outside origin
    // near the surface must NOT fall through to the far root — that skips the entry
    // interface and fakes an exit from a region the ray never entered (review finding).
    // The sign of c is trustworthy for spawned origins: the fp-relative offset (≥256 ulps
    // of |p|) exceeds the discriminant's rounding noise (a few ulps) by ~2 orders — the
    // margin the six-agent audit derived; shrink FP_UNCERTAINTY_REL and re-derive.
    t = (c < 0.0) ? max(ta, tb) : min(ta, tb);
    return (t > 0.0);
}

// Outward surface normal at p (a point on/near the surface).
vec3 sphere_normal(vec3 p, Sphere sp) {
    return normalize(p - sp.center);
}

// The INTERVAL form (impl-plan-sdf-as-shape T2) — entry and exit, not the nearest
// root: this is what a shape declaring \`marchBound\` hands its marched intersect, and
// what a shape bounded BY a sphere gets. Entry is clamped to 0 (an origin inside the
// sphere enters at once); false = the ray misses entirely. Deliberately a sibling of
// sphere_intersect rather than a rewrite of it — the closed-form arm's root-selection
// discipline must not move.
bool sphere_interval(Ray ray, Sphere sp, out float t0, out float t1) {
    vec3 oc = ray.origin - sp.center;
    float b = dot(oc, ray.direction);
    vec3 perp = oc - b * ray.direction;
    float disc = sp.radius * sp.radius - dot(perp, perp);   // robust form: see sphere_intersect
    if (disc < 0.0) return false;
    float c = dot(oc, oc) - sp.radius * sp.radius;
    float q = (b >= 0.0) ? -b - sqrt(disc) : -b + sqrt(disc);
    if (q == 0.0) return false;
    float ta = q, tb = c / q;
    t1 = max(ta, tb);
    if (t1 <= 0.0) return false;   // the whole sphere is behind the ray (sliver intervals
                                   // are the marcher's own t_stop guard's job)
    t0 = max(min(ta, tb), 0.0);
    return true;
}

// Marching (\`sphere_sdf_intersect\`) and the gradient normal (\`sphere_sdf_normal\`)
// are GENERATED from sphere_sdf when a program marches this shape — fable-sdf-contract
// §4 (emitSdfIntersect/emitSdfNormal in geometry/index.ts carry the rules).

// Surface parameterization — the (θ,φ) equirectangular chart from the outward direction.
// u = longitude ∈ [0,1), v = latitude (v=0 at the +y pole). AXIS-ALIGNED (fable-imagery P1
// §7.2 v1): the analytic fold dissolves a sphere's rotation (a sphere IS rotation-invariant),
// so this chart has no authored orientation to inherit — a chart-frame carry is the deferred fix.
vec2 sphere_uv(vec3 p, Sphere sp) {
    vec3 d = normalize(p - sp.center);
    float u = atan(d.z, d.x) / TWO_PI + 0.5;
    float v = acos(clamp(d.y, -1.0, 1.0)) / PI;
    return vec2(u, v);
}
`,Ao={type:"sphere",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:ko,provides:{sdf:!0,analytic:!0},marchBound:"self",similarityClosed:!0,uvChart:!0,bounds(e){const t=e.center??[0,0,0],n=e.radius;return{min:[t[0]-n,t[1]-n,t[2]-n],max:[t[0]+n,t[1]+n,t[2]+n]}}},$o=`// Plane — one primitive, both backends' math (included wholesale when present, §2.12).
// Convention: the surface dot(p, normal) + offset = 0, normal unit (canonicalPlane
// normalizes at plan time — the SDF expression is a true distance bound only then).
// Provides (struct GENERATED from descriptor rows — A1): plane_sdf() (signed distance / containment), plane_intersect(),
// plane_normal().

float plane_sdf(vec3 p, Plane pl) {
    return dot(p, pl.normal) + pl.offset;
}

// Intersection with the plane dot(p, normal) + offset = 0 (matches the SDF convention).
// Floor 0, not an epsilon: a ray_spawn'd origin sits hit.eps off the plane, so its
// re-root is strictly negative (impl-plan-epsilon-discipline — escape is the offset's job).
bool plane_intersect(Ray ray, Plane pl, out float t) {
    float denom = dot(ray.direction, pl.normal);
    if (abs(denom) < 1e-8) return false;   // ray parallel to the plane
    t = -(dot(ray.origin, pl.normal) + pl.offset) / denom;
    return (t > 0.0);
}

// Outward surface normal — a plane's normal IS its parameter (trivial body, uniform signature).
vec3 plane_normal(vec3 p, Plane pl) {
    return pl.normal;
}

// Marching (\`plane_sdf_intersect\`) and the gradient normal (\`plane_sdf_normal\`) are
// GENERATED from plane_sdf when a program marches this shape — fable-sdf-contract §4.
// The plane is the UNBOUNDED shape (impl-plan-sdf-as-shape §2.3): it declares no
// bound, so it is always visited and the caller passes the open interval
// [near, running nearest] — the generated loop is unchanged by that, it simply
// never leaves early.
`;function Io(e,t=0){const n=1/Math.hypot(e[0],e[1],e[2]);return{normal:[e[0]*n,e[1]*n,e[2]*n],offset:t*n}}const Lo={type:"plane",params:[{name:"normal",kind:"direction",shape:"vec3",required:!0,constraint:{kind:"min-length",value:1e-8}},{name:"offset",kind:"length",shape:"number",required:!1,default:0}],glsl:$o,provides:{sdf:!0,analytic:!0},marchBound:"unbounded",similarityClosed:!0,canonicalize:e=>({...e,...Io(e.normal,e.offset)}),fold:(e,t)=>{const n=_a(t,e.normal),i=t.translation;return{...e,normal:n,offset:t.scale*e.offset-(i[0]*n[0]+i[1]*n[1]+i[2]*n[2])}}},Po=`// Box (axis-aligned canonical form — rotation comes from placement: the rigid-residual
// arm for constant rotations, the frame tier for instanced placements). Both backends'
// math in one wholesale file (§2.12); placement-fold stage 4 added the analytic pair.
// Provides (struct GENERATED from descriptor rows — A1): box_sdf() (also the analytic
// backend's containment query), box_intersect(), box_normal().

float box_sdf(vec3 p, Box b) {
    vec3 d = abs(p - b.center) - b.halfSize;
    return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0);
}

// Nearest intersection strictly ahead of the ray (t > 0) — the slab method. direction is
// unit; a zero component gives ±inf slab times that min/max resolve (the bvh_aabb_hit
// convention). The FAR bound is the caller's job (t < hit.t / t < maxDist).
// Root selection by the INSIDE test (tn < 0 ⇔ origin inside the box), never by a
// t-threshold: an outside origin near a face must NOT fall through to the exit face —
// that skips the entry interface and fakes an exit from a region the ray never entered
// (the sphere_intersect review finding, transcribed). The floor is 0, not an epsilon:
// self-intersection escape is OWNED by ray_spawn's provenance offset (hit.eps —
// impl-plan-epsilon-discipline); a floor here deleted real shallow hits (the measured
// slab-albedo J2 leak — this box IS that witness's geometry).
bool box_intersect(Ray ray, Box b, out float t) {
    vec3 inv = 1.0 / ray.direction;
    vec3 t0 = (b.center - b.halfSize - ray.origin) * inv;
    vec3 t1 = (b.center + b.halfSize - ray.origin) * inv;
    vec3 tsm = min(t0, t1), tbg = max(t0, t1);
    float tn = max(max(tsm.x, tsm.y), tsm.z);
    float tf = min(min(tbg.x, tbg.y), tbg.z);
    if (tf < tn) return false;
    t = (tn < 0.0) ? tf : tn;
    return t > 0.0;
}

// Outward surface normal at p (a point on/near the surface): the dominant axis of the
// unit-cube map — exact on faces, the nearer face at edges/corners.
vec3 box_normal(vec3 p, Box b) {
    vec3 q = (p - b.center) / b.halfSize;
    vec3 a = abs(q);
    if (a.x >= a.y && a.x >= a.z) return vec3(sign(q.x), 0.0, 0.0);
    if (a.y >= a.z) return vec3(0.0, sign(q.y), 0.0);
    return vec3(0.0, 0.0, sign(q.z));
}

// The INTERVAL form (impl-plan-sdf-as-shape T2) — entry/exit of the slab intersection,
// the shape a marched arm consumes. Entry clamped to 0; sibling of box_intersect, which
// stays untouched.
bool box_interval(Ray ray, Box b, out float t0, out float t1) {
    vec3 inv = 1.0 / ray.direction;
    vec3 ta = (b.center - b.halfSize - ray.origin) * inv;
    vec3 tb = (b.center + b.halfSize - ray.origin) * inv;
    vec3 tsm = min(ta, tb), tbg = max(ta, tb);
    float tn = max(max(tsm.x, tsm.y), tsm.z);
    float tf = min(min(tbg.x, tbg.y), tbg.z);
    if (tf < tn || tf <= 0.0) return false;   // behind the ray — see sphere_interval
    t0 = max(tn, 0.0);
    t1 = tf;
    return true;
}

// Marching (\`box_sdf_intersect\`) and the gradient normal (\`box_sdf_normal\`) are
// GENERATED from box_sdf when a program marches this shape — fable-sdf-contract §4.
`,Mo={type:"box",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"halfSize",kind:"length",shape:"vec3",required:!0,constraint:{kind:"positive"}}],glsl:Po,provides:{sdf:!0,analytic:!0},marchBound:"self",similarityClosed:!1,bounds(e){const t=e.center??[0,0,0],n=e.halfSize;return{min:[t[0]-n[0],t[1]-n[1],t[2]-n[2]],max:[t[0]+n[0],t[1]+n[1],t[2]+n[2]]}}},Do=`// Quad (parallelogram, analytic backend only) — corner + u·edge1 + v·edge2, u,v ∈ [0,1].
// Zero-thickness: it never claims containment in scene_region_at, so it is naturally
// ONE-SIDED under the region_to emission convention (impl-plan-area-lights pinned
// deviation). The \`normal\` FIELD is the precompiled unit cross(edge1, edge2) — the
// emitting side, the SAME compile-time literal the quad light's sampler bakes (hit side
// and sample side agree bit-exactly by construction; never recompute it per-fragment).
// Provides (struct GENERATED from descriptor rows — A1): quad_intersect(), quad_normal().

bool quad_intersect(Ray ray, Quad q, out float t) {
    float denom = dot(ray.direction, q.normal);
    if (abs(denom) < 1e-8) return false;                   // parallel to the quad's plane
    t = dot(q.corner - ray.origin, q.normal) / denom;
    if (t <= 0.0) return false;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)
    vec3 local = ray.origin + ray.direction * t - q.corner;  // Euclidean backend
    // Inside test via the plane's 2x2 Gram system (edges need not be orthogonal).
    float e11 = dot(q.edge1, q.edge1), e22 = dot(q.edge2, q.edge2), e12 = dot(q.edge1, q.edge2);
    float d1 = dot(local, q.edge1), d2 = dot(local, q.edge2);
    float det = e11 * e22 - e12 * e12;                     // > 0 (Validator rejects degenerate)
    float u = (d1 * e22 - d2 * e12) / det;
    float v = (d2 * e11 - d1 * e12) / det;
    return (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0);
}

// The emitting-side normal — stored, never recomputed (see the struct comment).
vec3 quad_normal(vec3 p, Quad q) {
    return q.normal;
}

// Surface parameterization — the natural [0,1]² along the quad's own edges (edge1 = u,
// edge2 = v). Placement-correct for FREE: the similarity fold carries the quad's orientation
// in its edge vectors, so no chart frame is needed. Same 2×2 Gram solve as quad_intersect
// (edges need not be orthogonal).
vec2 quad_uv(vec3 p, Quad q) {
    vec3 local = p - q.corner;
    float e11 = dot(q.edge1, q.edge1), e22 = dot(q.edge2, q.edge2), e12 = dot(q.edge1, q.edge2);
    float d1 = dot(local, q.edge1), d2 = dot(local, q.edge2);
    float det = e11 * e22 - e12 * e12;
    float u = (d1 * e22 - d2 * e12) / det;
    float v = (d2 * e11 - d1 * e12) / det;
    return vec2(u, v);
}
`;function Gi(e,t){return[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]]}function xa(e,t){const[n,i,r]=Gi(e,t),a=Math.hypot(n,i,r);return[n/a,i/a,r/a]}const Co={type:"quad",params:[{name:"corner",kind:"point",shape:"vec3",required:!0},{name:"edge1",kind:"vector",shape:"vec3",required:!0},{name:"edge2",kind:"vector",shape:"vec3",required:!0}],glsl:Do,provides:{sdf:!1,analytic:!0},similarityClosed:!0,uvChart:!0,thin:!0,derivedFields:[{name:"normal",kind:"direction",shape:"vec3"}],derivedCtorFields:e=>[xa(e.edge1,e.edge2)],validateValues(e){const t=Gi(e.edge1,e.edge2);return Math.hypot(t[0],t[1],t[2])<1e-8?["edges are parallel or near-parallel — area |edge1 × edge2| must be >= 1e-8"]:[]},bounds(e){const t=e.corner,n=e.edge1,i=e.edge2,r=[t,[t[0]+n[0],t[1]+n[1],t[2]+n[2]],[t[0]+i[0],t[1]+i[1],t[2]+i[2]],[t[0]+n[0]+i[0],t[1]+n[1]+i[1],t[2]+n[2]+i[2]]],a=[1/0,1/0,1/0],s=[-1/0,-1/0,-1/0];for(const o of r)for(let l=0;l<3;l++)o[l]<a[l]&&(a[l]=o[l]),o[l]>s[l]&&(s[l]=o[l]);return{min:a,max:s}}},No=`// Cylinder (finite, capped, canonical Y-axis — orientation is PLACEMENT, not shape:
// a tilted cylinder is transform.rotation through the rigid-residual/frame arms,
// exactly like box). Both backends' math in one wholesale file (§2.12);
// placement-fold stage 4 added the analytic pair.
// Provides (struct GENERATED from descriptor rows — A1): cylinder_sdf() (also the
// analytic backend's containment query), cylinder_intersect(), cylinder_normal().

// Exact signed distance to the capped cylinder (not a bound): correct sign, never
// overestimates, exact near the surface — full quality for marching, containment,
// and gradient normals alike.
float cylinder_sdf(vec3 p, Cylinder c) {
    vec3 q = p - c.center;
    vec2 d = vec2(length(q.xz) - c.radius, abs(q.y) - c.halfHeight);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

// Nearest intersection strictly ahead of the ray (t > 0): the capped cylinder as the
// INTERVAL intersection of the axis slab and the infinite tube — caps and side fall
// out of one [tn, tf] pair, no per-face candidate juggling. Root selection by the
// INSIDE test (tn < 0 ⇔ origin inside), the sphere_intersect discipline.
bool cylinder_intersect(Ray ray, Cylinder c, out float t) {
    vec3 q = ray.origin - c.center;
    vec3 d = ray.direction;
    float tn, tf;
    if (abs(d.y) > 1e-12) {
        float ta = (-c.halfHeight - q.y) / d.y;
        float tb = ( c.halfHeight - q.y) / d.y;
        tn = min(ta, tb); tf = max(ta, tb);
    } else {
        if (abs(q.y) > c.halfHeight) return false;   // axis-normal ray outside the slab
        tn = -1.0e30; tf = 1.0e30;
    }
    float a  = d.x * d.x + d.z * d.z;
    float bq = q.x * d.x + q.z * d.z;
    float cc = q.x * q.x + q.z * q.z - c.radius * c.radius;
    if (a > 1e-12) {
        // The sphere_intersect robust form in 2D: bq² − a·cc = a·r² − (q × d)² (Lagrange's
        // identity), which avoids subtracting two numbers of size |q|² for thin, distant
        // tubes; the near root as cc/Q.
        float cross_qd = q.x * d.z - q.z * d.x;
        float disc = a * c.radius * c.radius - cross_qd * cross_qd;
        if (disc < 0.0) return false;
        float Q = (bq >= 0.0) ? -bq - sqrt(disc) : -bq + sqrt(disc);
        if (Q == 0.0) return false;   // tangent through the origin
        float ra = Q / a, rb = cc / Q;
        tn = max(tn, min(ra, rb));
        tf = min(tf, max(ra, rb));
        if (tf < tn) return false;
    } else if (cc > 0.0) {
        return false;   // axis-parallel ray outside the tube
    }
    t = (tn < 0.0) ? tf : tn;
    return t > 0.0;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)
}

// Outward surface normal at p (a point on/near the surface): the smaller surface
// residual picks the face — exact on caps and side, the nearer face at the rim.
vec3 cylinder_normal(vec3 p, Cylinder c) {
    vec3 q = p - c.center;
    float dy = c.halfHeight - abs(q.y);
    float dr = c.radius - length(q.xz);
    if (dy < dr) return vec3(0.0, sign(q.y), 0.0);
    return normalize(vec3(q.x, 0.0, q.z));
}

// The INTERVAL form (impl-plan-sdf-as-shape T2) — the slab ∩ tube interval that
// cylinder_intersect already computes internally, exposed as entry/exit for a marched
// arm. Entry clamped to 0; cylinder_intersect stays untouched.
bool cylinder_interval(Ray ray, Cylinder c, out float t0, out float t1) {
    vec3 q = ray.origin - c.center;
    vec3 d = ray.direction;
    float tn, tf;
    if (abs(d.y) > 1e-12) {
        float ta = (-c.halfHeight - q.y) / d.y;
        float tb = ( c.halfHeight - q.y) / d.y;
        tn = min(ta, tb); tf = max(ta, tb);
    } else {
        if (abs(q.y) > c.halfHeight) return false;
        tn = -1.0e30; tf = 1.0e30;
    }
    float a  = d.x * d.x + d.z * d.z;
    float bq = q.x * d.x + q.z * d.z;
    float cc = q.x * q.x + q.z * q.z - c.radius * c.radius;
    if (a > 1e-12) {
        // The sphere_intersect robust form in 2D: bq² − a·cc = a·r² − (q × d)² (Lagrange's
        // identity), which avoids subtracting two numbers of size |q|² for thin, distant
        // tubes; the near root as cc/Q.
        float cross_qd = q.x * d.z - q.z * d.x;
        float disc = a * c.radius * c.radius - cross_qd * cross_qd;
        if (disc < 0.0) return false;
        float Q = (bq >= 0.0) ? -bq - sqrt(disc) : -bq + sqrt(disc);
        if (Q == 0.0) return false;   // tangent through the origin
        float ra = Q / a, rb = cc / Q;
        tn = max(tn, min(ra, rb));
        tf = min(tf, max(ra, rb));
    } else if (cc > 0.0) {
        return false;
    }
    if (tf < tn || tf <= 0.0) return false;   // behind the ray — see sphere_interval
    t0 = max(tn, 0.0);
    t1 = tf;
    return true;
}

// Marching (\`cylinder_sdf_intersect\`) and the gradient normal (\`cylinder_sdf_normal\`)
// are GENERATED from cylinder_sdf when a program marches this shape — fable-sdf-contract §4.
`,Oo={type:"cylinder",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"halfHeight",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:No,provides:{sdf:!0,analytic:!0},marchBound:"self",similarityClosed:!1,bounds(e){const t=e.center??[0,0,0],n=e.radius,i=e.halfHeight;return{min:[t[0]-n,t[1]-i,t[2]-n],max:[t[0]+n,t[1]+i,t[2]+n]}}},Fo=`// Disk (flat circular, ZERO-THICKNESS, analytic backend only) — center + unit normal +
// radius. Included wholesale when present (§2.12). Second tenant of the thin machinery
// (quad's sibling): never claims containment, one-sided under region_to emission,
// back-face hits probe the entering side (audit H2).
// The \`normal\` is a canonical UNIT parameter (descriptor canonicalize — framework-applied
// once; the disk light's sampler shares the SAME normalized value, the one-sided pin).
// Transcribed from pbrt-v4 Disks: plane intersection + squared-radial test, no quadratic.
// Provides (struct GENERATED from descriptor rows — A1): disk_intersect(), disk_normal().

bool disk_intersect(Ray ray, Disk d, out float t) {
    float denom = dot(ray.direction, d.normal);
    if (abs(denom) < 1e-8) return false;                   // parallel to the disk's plane
    t = dot(d.center - ray.origin, d.normal) / denom;
    if (t <= 0.0) return false;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)
    vec3 local = ray.origin + ray.direction * t - d.center;  // ~in-plane (O(t·ulp) residual,
    return dot(local, local) <= d.radius * d.radius;         //  same class as quad's Gram solve)
}

// The emitting-side normal — stored, unit by canonicalization (never recompute).
vec3 disk_normal(vec3 p, Disk d) {
    return d.normal;
}

// Surface parameterization — polar (r/R, θ/2π) in the disk's plane. The RADIAL coordinate is
// orientation-free; the ANGULAR reference comes from build_basis(normal) (fable-imagery P1
// §7.2 v1): the fold dissolves the disk's in-plane rotation, so θ=0 is a derived direction,
// not an authored one — the chart-frame carry is the deferred fix.
vec2 disk_uv(vec3 p, Disk d) {
    vec3 local = p - d.center;
    vec3 t, b;
    build_basis(d.normal, t, b);
    float r = length(local) / d.radius;
    float theta = atan(dot(local, b), dot(local, t)) / TWO_PI + 0.5;
    return vec2(r, theta);
}
`;function jt(e){const t=1/Math.hypot(e[0],e[1],e[2]);return[e[0]*t,e[1]*t,e[2]*t]}const Bo={type:"disk",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"normal",kind:"direction",shape:"vec3",required:!1,default:[0,1,0],constraint:{kind:"min-length",value:1e-8}}],glsl:Fo,provides:{sdf:!1,analytic:!0},similarityClosed:!0,uvChart:!0,thin:!0,canonicalize:e=>({...e,normal:jt(e.normal)}),bounds(e){const t=e.center??[0,0,0],n=e.radius;return{min:[t[0]-n,t[1]-n,t[2]-n],max:[t[0]+n,t[1]+n,t[2]+n]}}},qo=`// Torus — the ring standing about the canonical Y axis (orientation is PLACEMENT,
// like box and cylinder). \`ringRadius\` runs from the centre to the middle of the tube,
// \`tubeRadius\` is the tube itself.
//
// MARCHED ONLY. A torus has a closed form — a quartic — but its roots need a numerically
// delicate solver, and its field is exact and cheap, so this is the shape that shows what
// the merge means: nothing here differs from sphere.glsl except which intersect line the
// generator emits. It is also the first shape whose march bound is a DIFFERENT primitive
// (a cylinder of radius R+r and half-height r — see torus.ts), which is the interesting
// half: the marched arm only ever runs inside that cylinder's ray interval.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): torus_sdf(), torus_uv().

// Exact signed distance: the distance in the (radial, axial) half-plane from the tube's
// circular cross-section — the standard revolution form, correct sign, never overestimating.
float torus_sdf(vec3 p, Torus t) {
    vec2 c = vec2(length(p.xz) - t.ringRadius, p.y);
    return length(c) - t.tubeRadius;
}

// Marching (\`torus_sdf_intersect\`) and the gradient normal (\`torus_sdf_normal\`) are
// GENERATED from torus_sdf when a program marches this shape — fable-sdf-contract §4.

// Surface parameterization — the torus's OWN two angles, which is the whole appeal of
// charting one: u runs around the ring, v around the tube. Both in [0,1).
vec2 torus_uv(vec3 p, Torus t) {
    float u = atan(p.z, p.x) / TWO_PI + 0.5;
    float v = atan(p.y, length(p.xz) - t.ringRadius) / TWO_PI + 0.5;
    return vec2(u, v);
}
`,zo={type:"torus",params:[{name:"ringRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"tubeRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:qo,provides:{sdf:!0,analytic:!1},marchBound:{type:"cylinder",values:e=>({radius:e.ringRadius+e.tubeRadius,halfHeight:e.tubeRadius})},similarityClosed:!1,uvChart:!0,validateValues(e){return e.tubeRadius>=e.ringRadius?[`torus: tubeRadius (${e.tubeRadius}) must be smaller than ringRadius (${e.ringRadius}) — the tube would swallow the hole`]:[]}},jo=`// Bottle — a rounded-cylinder body and neck, smooth-unioned, hollowed to a glass shell
// and chopped open at the lip, with a punt dimple pushed up into the base.
//
// The point of having it here: it is the first occupant that is a CONSTRUCTION rather
// than a formula — five operators over two primitives — and it costs the compiler
// exactly what a sphere costs. Everything it needs is in this file, prefixed and
// file-private, exactly like the vendored knob's helpers: a shape's internal maths is
// its own business. (Composing shapes at the SCENE level is a different question, and
// a deliberately open one — nothing here anticipates it.)
//
// Fill it with a dielectric and the interior-marching path (|d| stepping, region
// classification) is what renders the glass.
//
// The local frame: origin at the CENTRE of the body cylinder, +Y up the neck. So the
// body spans y ∈ [−baseHeight, +baseHeight] and the neck sits on top of it — see
// bottle.ts, whose bound is derived from exactly these extents.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): bottle_sdf().

// ---- the operators this shape is built from (file-private) ------------------
// All three are 1-Lipschitz in 1-Lipschitz operands, which is what keeps the composed
// field safe to march: a 1-Lipschitz function vanishing on the surface can never
// OVERESTIMATE the distance to it (moving to the nearest zero changes the value by at
// most the distance travelled). For the quadratic smooth union that holds because its
// gradient is a convex combination of its operands' — ∂/∂a = 1−u, ∂/∂b = u with
// u = ½(k−|a−b|)/k ∈ [0, ½].
//
// Blends do move the SURFACE: a smooth union is up to k/4 LARGER than the hard one, a
// smooth intersection up to k/4 smaller. bottle.ts pays that k/4 in the bound.

float bottle_smooth_union(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0);
    return min(a, b) - 0.25 * h * h / k;
}

float bottle_smooth_intersect(float a, float b, float k) {
    return -bottle_smooth_union(-a, -b, k);
}

// Rounded capped cylinder about the canonical Y axis. The fillet is inset from BOTH the
// radius and the half-height, so the extents are exactly (radius, halfHeight) whatever
// \`rounded\` is — the other convention (inset radially, added axially) would make every
// derived bound rounded-dependent in one axis only. Requires rounded ≤ min(radius,
// halfHeight), which bottle.ts checks.
float bottle_cylinder(vec3 p, float radius, float halfHeight, float rounded) {
    vec2 q = vec2(length(p.xz), p.y);
    vec2 w = abs(q) - vec2(radius - rounded, halfHeight - rounded);
    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - rounded;
}

// ---- the shape --------------------------------------------------------------

// The SOLID profile, before hollowing — the shared source for the shell and (later, if
// a liquid region wants it) the cavity, so the two can never drift.
float bottle_solid(vec3 q, Bottle b) {
    float body = bottle_cylinder(q, b.baseRadius, b.baseHeight, b.rounded);
    vec3 qn = q - vec3(0.0, b.baseHeight + b.neckHeight, 0.0);
    float neck = bottle_cylinder(qn, b.neckRadius, b.neckHeight, b.rounded);
    float solid = bottle_smooth_union(body, neck, b.smoothJoin);
    if (b.punt > 0.0) {
        // The dimple: a sphere pushed up into the underside of the body.
        float dimple = length(q + vec3(0.0, b.baseHeight, 0.0)) - b.punt;
        solid = bottle_smooth_intersect(solid, -dimple, b.smoothJoin);
    }
    return solid;
}

// The glass SHELL: the solid hollowed to a wall of \`thickness\` (|d| − t, the onion),
// neck chopped open a third of a neck-height above the lip joint. Both the chop and the
// punt SHRINK the solid — a smooth intersection can only add to the field — so the
// extent is the solid's plus the onion's one \`thickness\` outward, which is what makes
// bottle.ts's bound derivable.
float bottle_sdf(vec3 p, Bottle b) {
    float shell = abs(bottle_solid(p, b)) - b.thickness;
    float top = p.y - (b.baseHeight + b.neckHeight + b.neckHeight / 3.0);
    return bottle_smooth_intersect(shell, top, b.thickness);
}

// Marching (\`bottle_sdf_intersect\`) and the gradient normal (\`bottle_sdf_normal\`) are
// GENERATED from bottle_sdf when a program marches this shape — fable-sdf-contract §4.
// A shell this thin is exactly the case the gradient normal exists for: no face of it
// has a closed form.
`;function Go(e){const t=e.baseRadius,n=e.baseHeight,i=e.neckHeight,r=e.thickness,a=e.smoothJoin;return{radius:t+r+.25*a,yTop:n+i+i/3,yBot:-(n+r+.25*a)}}const Uo={type:"bottle",params:[{name:"baseRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"baseHeight",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"neckRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"neckHeight",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"thickness",kind:"length",shape:"number",required:!1,default:.03,constraint:{kind:"positive"}},{name:"rounded",kind:"length",shape:"number",required:!1,default:.05,constraint:{kind:"nonnegative"}},{name:"smoothJoin",kind:"length",shape:"number",required:!1,default:.3,constraint:{kind:"positive"}},{name:"punt",kind:"length",shape:"number",required:!1,default:0,constraint:{kind:"nonnegative"}}],glsl:jo,provides:{sdf:!0,analytic:!1},marchBound:{type:"cylinder",values:e=>{const t=Go(e);return{center:[0,(t.yTop+t.yBot)/2,0],radius:t.radius,halfHeight:(t.yTop-t.yBot)/2}}},similarityClosed:!1,validateValues(e){const t=[],n=e.rounded,i=e.neckRadius,r=e.baseRadius,a=e.thickness,s=Math.min(r,e.baseHeight,i,e.neckHeight);return n>s&&t.push(`bottle: rounded (${n}) exceeds the smallest half-extent (${s}) — the fillet is inset from both, so it cannot be larger`),a>=i&&t.push(`bottle: thickness (${a}) must be less than neckRadius (${i}) — the wall would close the bore`),i>r&&t.push(`bottle: neckRadius (${i}) must not exceed baseRadius (${r}) — the neck is the narrow end`),e.punt>0&&e.punt>=e.baseHeight&&t.push(`bottle: punt (${e.punt}) must be less than baseHeight (${e.baseHeight}) — the dimple would push through the shoulder`),t}},Ho=`// Knob — a VENDORED model from NVIDIA's sdf-explorer corpus, and the family's first.
//
// VENDORED, NOT OURS. The copyright and licence block below is verbatim and governs the
// maths under it. This file was chosen deliberately: most of that corpus is CC BY-NC-SA
// 3.0, and this one is MIT, so it can sit in the library on the same terms as everything
// else. A CC-licensed model would need its own answer before it lands here.
//
// PORTED, minimally, and the port is entirely mechanical:
//   · every helper is PREFIXED (\`knob_sd_sphere\`, \`knob_rot\`, …). The corpus was written
//     to be compiled ONE MODEL AT A TIME and its helper names collide across files; here
//     every occupant's file is included wholesale into one program, so the prefix is what
//     makes a second vendored model possible at all.
//   · the bare \`sdf(vec3)\` became \`knob_sdf(vec3, Knob)\`, reading \`radius\` off the
//     struct — the corpus has no placement or scale of its own (position/rotation are
//     placement's, per the canonical-field rule — fable-sdf-contract §2).
//   · \`pi\` (a host global there) became the core PI.
// Nothing inside the maths was touched, including the vendored file's own smooth
// operators — a vendored model brings its own vocabulary, and swapping in shared
// operators would quietly change the model.
//
// THE BOUND IS MEASURED, not guessed (knob.ts): the corpus documents no per-model
// extent, so the field was transcribed to TS and sampled — the same twin the containment
// vitest runs. That is the recipe every future vendored model follows.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): knob_sdf().

/*******************************************************************************
 * The MIT License (MIT)
 * Copyright (c) 2021, NVIDIA CORPORATION.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 ******************************************************************************/

// ---- helper maths (vendored) ------------------------------------------------

mat3 knob_rot(vec3 axis, float angle) {
    // http://www.neilmendoza.com/glsl-rotation-about-an-arbitrary-axis/
    axis = normalize(axis);
    float s = sin(angle);
    float c = cos(angle);
    float oc = 1.0 - c;
    return mat3(oc*axis.x*axis.x+c,         oc*axis.x*axis.y-axis.z*s,  oc*axis.z*axis.x+axis.y*s,
                oc*axis.x*axis.y+axis.z*s,  oc*axis.y*axis.y+c,         oc*axis.y*axis.z-axis.x*s,
                oc*axis.z*axis.x-axis.y*s,  oc*axis.y*axis.z+axis.x*s,  oc*axis.z*axis.z+c);
}

// distance functions, from https://iquilezles.org/articles/distfunctions/
float knob_sd_sphere(vec3 v, float r) {
    return length(v) - r;
}

float knob_sd_torus(vec3 p, vec2 t) {
    vec2 q = vec2(length(p.xz) - t.x, p.y);
    return length(q) - t.y;
}

float knob_sd_cone(vec3 p, vec2 c) {
    // c is the sin/cos of the angle
    float q = length(p.xy);
    return dot(c, vec2(q, p.z));
}

float knob_sd_capped_cylinder(vec3 p, float h, float r) {
    vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(h, r);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float knob_sd_tri_prism(vec3 p, vec2 h) {
    vec3 q = abs(p);
    return max(q.z - h.y, max(q.x*0.866025 + p.y*0.5, -p.y) - h.x*0.5);
}

float knob_smooth_union(float d1, float d2, float k) {
    float h = clamp(0.5 + 0.5*(d2 - d1)/k, 0.0, 1.0);
    return mix(d2, d1, h) - k*h*(1.0 - h);
}

float knob_ssub(float d1, float d2, float k) {
    float h = clamp(0.5 - 0.5*(d2 + d1)/k, 0.0, 1.0);
    return mix(d2, -d1, h) + k*h*(1.0 - h);
}

// ---- the model (vendored) ---------------------------------------------------

float knob_base(vec3 p) {
    // Intersect two cones
    float base = knob_smooth_union(knob_sd_cone((p + vec3(0.0, 0.9, 0.0)) * knob_rot(vec3(1.0, 0.0, 0.0), -PI/2.0),
                                                vec2(PI/3.0, PI/3.0)),
                                   knob_sd_cone((p - vec3(0.0, 0.9, 0.0)) * knob_rot(vec3(1.0, 0.0, 0.0), PI/2.0),
                                                vec2(PI/3.0, PI/3.0)),
                                   0.02);
    // Bound the base radius
    base = max(base, knob_sd_capped_cylinder(p, 1.1, 0.25)) * 0.7;
    // Dig out the center
    base = max(-knob_sd_capped_cylinder(p, 0.6, 0.3), base);
    // Cut a slice of the pie
    base = max(-knob_sd_tri_prism((p + vec3(0.0, 0.0, -1.0)) * knob_rot(vec3(1.0, 0.0, 0.0), PI/2.0), vec2(1.2, 0.3)), base);
    return base;
}

float knob_shape(vec3 p) {
    float sphere = knob_sd_sphere(p, 1.0);
    float cutout = knob_sd_sphere(p - vec3(0.0, 0.5, 0.5), 0.7);
    float cutout_etch = knob_sd_torus((p - vec3(0.0, 0.2, 0.2)) * knob_rot(vec3(1.0, 0.0, 0.0), -PI/4.0), vec2(1.0, 0.05));
    float innersphere = knob_sd_sphere(p - vec3(0.0, 0.0, 0.0), 0.75);

    // Cutout sphere
    float d = knob_ssub(cutout, sphere, 0.1);

    // Add eye, etch the sphere
    d = min(d, innersphere);
    d = max(-cutout_etch, d);

    // Add base
    d = min(knob_ssub(sphere, knob_base(p - vec3(0.0, -0.775, 0.0)), 0.1), d);
    return d;
}

// ---- ours: placement + the marched intersect --------------------------------

// \`radius\` is the model's own unit sphere in world units: the corpus model is authored
// at radius 1 (its 0.8 internal scale is part of the vendored maths and stays inside).
float knob_sdf(vec3 p, Knob k) {
    vec3 q = p / k.radius;
    const float scale = 0.8;
    return knob_shape(q / scale) * scale * k.radius;
}

// Marching (\`knob_sdf_intersect\`) and the gradient normal (\`knob_sdf_normal\`) are
// GENERATED from knob_sdf when a program marches this shape — fable-sdf-contract §4.
`,Wo=.88,ur=.8,hr=-.86,Vo={type:"knob",params:[{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:Ho,provides:{sdf:!0,analytic:!1},marchBound:{type:"cylinder",values:e=>{const t=e.radius;return{center:[0,t*(ur+hr)/2,0],radius:t*Wo,halfHeight:t*(ur-hr)/2}}},similarityClosed:!1},Xo=`// Menger sponge — IQ's classic, as an ordinary occupant. \`size\` is the half-extent of
// the enclosing cube (the sponge is that cube, carved down).
//
// The construction is subtractive, which is what makes it cheap: start with a box, then
// at each scale fold space into a 3×3×3 cell (\`mod(q·s, 2) − 1\`) and MAX out a cross of
// three square tubes. Each iteration triples s, so the holes get three times finer.
// Seven levels is past the point where more resolves on screen at ordinary framing.
//
// SUBTRACTIVE ⇒ THE BOUND IS FREE, the same argument the eroded shapes make: max() only
// raises the field, so the sponge never leaves its cube and \`marchBound\` is that cube
// exactly (menger.ts). The reference library bounded it with a sphere of radius 1.9·size
// — 6× the volume, all of it empty corner.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): menger_sdf().

// The cheap max-form box the sponge's own iteration is tuned around (file-private).
// NOT box_sdf: that one is exact, this one underestimates outside the box — legal under
// the sdf clauses (never overestimates), and the DE's tuning assumes it.
float menger_cell_box(vec3 p, vec3 b) {
    vec3 d = abs(p) - b;
    return min(max(d.x, max(d.y, d.z)), length(max(d, 0.0)));
}

float menger_sdf(vec3 p, Menger m) {
    vec3 q = p / m.size;
    float d = menger_cell_box(q, vec3(1.0));
    float s = 1.0;
    for (int i = 0; i < int(m.iterations); i++) {
        vec3 a = mod(q * s, 2.0) - 1.0;
        s *= 3.0;
        vec3 r = abs(1.0 - 3.0 * abs(a));
        // the cross of three square tubes carved out of this cell
        float da = max(r.x, r.y);
        float db = max(r.y, r.z);
        float dc = max(r.z, r.x);
        d = max(d, (min(da, min(db, dc)) - 1.0) / s);
    }
    return m.size * d;   // back to world units — a field in q-space is a distance in q-space
}

// Marching (\`menger_sdf_intersect\`) and the gradient normal (\`menger_sdf_normal\`) are
// GENERATED from menger_sdf when a program marches this shape — fable-sdf-contract §4.
// The sponge is flat-faced everywhere, so the gradient taps read a face normal except
// exactly on an edge.
`,Ko={type:"menger",params:[{name:"size",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"iterations",kind:"scalar",shape:"number",required:!1,default:5,constraint:{kind:"positive"}}],glsl:Xo,provides:{sdf:!0,analytic:!1},marchBound:{type:"box",values:e=>({halfSize:[e.size,e.size,e.size]})},similarityClosed:!1,validateValues(e){const t=e.iterations;return!Number.isInteger(t)||t<1||t>8?[`menger: iterations (${t}) must be a whole number in 1…8 — level n has feature size 3⁻ⁿ, and past 8 that is far below a pixel`]:[]}},Yo=`// Apollonian gasket — the sphere-inversion IFS (evilryu/mla lineage), wrapped in an
// outer inversion that maps the space-filling gasket to a bounded object. \`morph\` is the
// inversion radius² that deforms it (~0.8…1.5; 1.2 is the classic still).
//
// WHY THIS SHAPE HAS A \`thickness\` ROW, which is the one real decision in the port. The
// gasket's limit set has EMPTY INTERIOR — the distance estimate is ≥ 0 everywhere and
// reaches 0 only ON the fractal (measured: zero negative samples over a 200³ grid). A
// marcher still renders it, because acceptance is \`d < march_epsilon(t)\` — but then the
// SHAPE IS A FUNCTION OF THE MARCHER'S TOLERANCE: change MARCH_EPSILON, or just look
// from further away (the epsilon grows with t), and the object thickens. That is exactly
// the class of accident this codebase legislates away elsewhere (the heterogeneous
// medium IS min(σ, majorant), with the clamp emitted in the lookup — fable-heterogeneous
// -media). So the object here is DECLARED to be the ε-neighbourhood of the limit set:
// \`thickness\` is that ε, authored in world units, and the field is a true signed
// distance to it with a genuine interior. A dielectric apollonian is then meaningful,
// containment works, and the picture no longer moves when the tolerance does.
//
// Subtracting a constant keeps the estimate conservative: if f ≤ dist(p, Z) then for p
// outside the thickened set, dist(p, Z_t) = dist(p, Z) − t ≥ f − t. Never overestimates.
//
// Deferred: the ORBIT TRAP. The reference exposes min(|p|, |p|²) over the orbit as
// colouring data, which wants a per-shape data channel this repo does not have yet
// (Hit.uv is a surface chart, and an orbit trap is not one — faking it there would be
// the kind of magic fable-imagery P2 explicitly refused).
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): apollonian_sdf().

// The core gasket: fold into ±1 cells, invert in a sphere of radius² \`morph\`, and
// accumulate the conformal scale — the estimate is the folded distance divided by it.
float apollonian_gasket(vec3 p, float morph, int iterations) {
    float scale = 1.0;
    for (int i = 0; i < iterations; i++) {
        p -= 2.0 * round(0.5 * p);
        float p2 = dot(p, p);
        float k = morph / max(p2, 1e-12);
        p *= k;
        scale *= k;
    }
    float res = min(abs(p.z) + abs(p.x), min(abs(p.x) + abs(p.y), abs(p.y) + abs(p.z)));
    return res / scale;
}

float apollonian_sdf(vec3 p, Apollonian a) {
    vec3 q = p / a.size;
    // The outer inversion. Its POLE is the local origin, where the gasket genuinely
    // accumulates (the origin is the pre-image of infinity, and the gasket fills space
    // there) — so the field going to zero at q = 0 is the shape, not an artifact. The
    // guard is only against the division itself.
    float s = 4.0 / max(dot(q, q), 1e-12);
    float d = 0.25 * apollonian_gasket(q * s + vec3(1.0), a.morph, int(a.iterations)) / s;
    return a.size * d - a.thickness;
}

// Marching (\`apollonian_sdf_intersect\`) and the gradient normal (\`apollonian_sdf_normal\`)
// are GENERATED from apollonian_sdf when a program marches this shape — fable-sdf-contract
// §4. This is the shape that leans on the step budget hardest: a distance ESTIMATE
// underestimates, so approach near the limit set is geometric rather than quadratic and
// the step count is the real cost.
`,Qo=e=>e.size*(1.6+.8*e.morph)+e.thickness,Zo={type:"apollonian",params:[{name:"size",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"morph",kind:"scalar",shape:"number",required:!1,default:1.2,constraint:{kind:"positive"}},{name:"thickness",kind:"length",shape:"number",required:!1,default:.012,constraint:{kind:"positive"}},{name:"iterations",kind:"scalar",shape:"number",required:!1,default:8,constraint:{kind:"positive"}}],glsl:Yo,provides:{sdf:!0,analytic:!1},marchBound:{type:"box",values:e=>{const t=Qo(e);return{halfSize:[t,t,t]}}},similarityClosed:!1,validateValues(e){const t=[],n=e.morph,i=e.iterations;return(n<.7||n>1.5)&&t.push(`apollonian: morph (${n}) must be in 0.7…1.5 — the bound fit (apollonian.ts) is measured over that band, and outside it the gasket grows past its own envelope`),(!Number.isInteger(i)||i<1||i>12)&&t.push(`apollonian: iterations (${i}) must be a whole number in 1…12`),t}},se={sphere:Ao,plane:Lo,box:Mo,quad:Co,cylinder:Oo,disk:Bo,torus:zo,bottle:Uo,knob:Vo,menger:Ko,apollonian:Zo};function Q(e){const t=se[e];if(!t)throw new Error(`geometry: primitive '${e}' has no descriptor (Planner/Validator should have rejected it)`);return t}function ce(e){return e.type[0].toUpperCase()+e.type.slice(1)}function Ei(e){const t=se[e];if(t===void 0)return!1;if(t.bounds!==void 0)return!0;const n=t.marchBound;return n!==void 0&&n!=="self"&&n!=="unbounded"}function Pt(e,t){const n=se[e];if(n===void 0)return null;const i=Ye(n,t);if(n.bounds)return n.bounds(i);const r=n.marchBound;return r!==void 0&&r!=="self"&&r!=="unbounded"?Pt(r.type,r.values(i)):null}function ze(e,t){const n=se[e];if(n!==void 0)return t!==void 0?(t==="sdf"?n.provides.sdf:n.provides.analytic)?t:void 0:n.provides.analytic?"analytic":"sdf"}function Ye(e,t){const n={...t};for(const i of e.params)n[i.name]===void 0&&i.default!==void 0&&(n[i.name]=i.default);return n}const mr=e=>Array.isArray(e)?ne(e):G(e);function Qe(e,t,n){const i=Ye(e,t),r=e.params.map(s=>{const o=mr(i[s.name]);return!n||s.kind==="direction"||s.kind==="angle"||s.kind==="scalar"?o:s.kind==="area"?`${n} * ${n} * ${o}`:`${n} * ${o}`}),a=(e.derivedCtorFields?.(i)??[]).map(mr);return`${ce(e)}(${[...r,...a].join(", ")})`}function Ea(e,t,n){return`${e.type}_sdf(${n.point}, ${Qe(e,t,n.scale)})`}function Jo(e,t,n,i){return`${e.type}_intersect(${n}, ${Qe(e,t,i)}, t)`}function Ui(e,t,n){return e.thin?"1.0e20":Ea(e,t,n)}function pr(e){const t=e.stepBudget!==void 0?String(e.stepBudget):"MAX_MARCH_STEPS",n=s=>`${e.type}_sdf(ray.origin + ${s} * ray.direction, s)`,i=e.refine!==void 0?`{ if (${e.type}_sdf_refine(ray, s, t, t)) return true; bound = march_epsilon(t); }`:"return true;",r=e.refine!==void 0?`    if (bound < 16.0 * march_epsilon(t) && t <= t_stop) { ${e.type}_sdf_refine(ray, s, t, t); return true; }
    return false;`:"    return bound < 16.0 * march_epsilon(t) && t <= t_stop;";return[...e.refine===void 0?[]:[`bool ${e.type}_sdf_refine(Ray ray, ${ce(e)} s, float t, out float tc) {`,`    bool neg0 = ${n("t")} < 0.0;`,"    float a = t, b = t, w = march_epsilon(t);","    bool crossed = false;",`    for (int i = 0; i < ${Math.min(12,Math.max(2,Math.ceil(Math.log2(2*e.refine+1))))}; i++) {`,"        if (crossed) break;","        b = a + w;",`        if ((${n("b")} < 0.0) != neg0) crossed = true;`,"        else { a = b; w *= 2.0; }","    }","    if (!crossed) { tc = t; return false; }","    for (int i = 0; i < 14; i++) {","        float m = 0.5 * (a + b);",`        if ((${n("m")} < 0.0) == neg0) a = m; else b = m;`,"    }","    tc = a;","    return true;","}"],`bool ${e.type}_sdf_intersect(Ray ray, ${ce(e)} s, float t0, float t1, out float t) {`,"    t = max(t0, MARCH_CLEARANCE);","    float t_stop = t1 + march_epsilon(t1);","    if (t > t_stop) return false;","    float t_prev = t;",`    float dv = ${n("t")};`,"    float bound = abs(dv);",`    for (int i = 0; i < ${t}; i++) {`,`        if (bound < march_epsilon(t)) ${i}`,"        t_prev = t;","        t += bound;","        if (t > t_stop) return false;",`        float dn = ${n("t")};`,"        if ((dn < 0.0) != (dv < 0.0)) {","            float a = t_prev, b = t;","            bool negA = dv < 0.0;","            for (int j = 0; j < 12; j++) {","                float m = 0.5 * (a + b);",`                if ((${n("m")} < 0.0) == negA) a = m; else b = m;`,"            }","            t = a;","            return true;","        }","        dv = dn;","        bound = abs(dv);","    }",r,"}"].join(`
`)}function el(e){const t=n=>`${n} * ${e.type}_sdf(p + ${n} * NORMAL_EPSILON, s)`;return[`vec3 ${e.type}_sdf_normal(vec3 p, ${ce(e)} s) {`,"    vec2 k = vec2(0.5773, -0.5773);",`    return normalize(${t("k.xyy")}`,`                   + ${t("k.yyx")}`,`                   + ${t("k.yxy")}`,`                   + ${t("k.xxx")});`,"}"].join(`
`)}function Si(e,t,n){const i={...t};for(const r of e.params){const a=t[r.name];if(a!==void 0)switch(r.kind){case"point":i[r.name]=Qn(n,a);break;case"vector":i[r.name]=Eo(n,a);break;case"direction":i[r.name]=_a(n,a);break;case"length":i[r.name]=Array.isArray(a)?a.map(s=>n.scale*s):n.scale*a;break;case"angle":case"scalar":break;case"area":i[r.name]=n.scale*n.scale*a;break}}return i}function Sa(e){return e.fold!==void 0||e.params.some(t=>t.kind==="point")}function Rt(e,t){const n=se[e];if(n===void 0)return t;const i=Ye(n,t);return n.canonicalize!==void 0?n.canonicalize(i):i}function tl(e,t,n){const i=Q(e);if(!i.similarityClosed&&!Ue(n.rotation))throw new Error(`geometry: '${e}' is not similarityClosed — a rotated placement cannot fold into its parameters (route through classifyPlacement)`);if(!Sa(i)&&!Et(n.translation))throw new Error(`geometry: '${e}' is CANONICAL (no position row — fable-sdf-contract §2) — a translated placement cannot fold into its parameters (route through classifyPlacement)`);const r=Ye(i,t),a=i.canonicalize!==void 0?i.canonicalize(r):r;return i.fold?i.fold(a,n):Si(i,a,n)}function nl(e){const t=se[e];if(t===void 0||!t.similarityClosed||!t.provides.analytic||t.derivedCtorFields!==void 0||(t.derivedFields?.length??0)>0||t.params.some(i=>i.kind!=="point"&&i.kind!=="length"))return null;let n=0;for(const i of t.params)n+=i.shape==="vec3"?3:1;return n<=4?n:null}function Hi(e,t,n){const i=Q(e);if((i.similarityClosed||Ue(n.rotation))&&(Sa(i)||Et(n.translation)))return{parameters:tl(e,t,n),residual:va};const r=Ye(i,t),a=i.canonicalize!==void 0?i.canonicalize(r):r,s=i.params.filter(d=>d.kind==="point"),o=i.params.some(d=>d.kind==="direction"||d.kind==="vector");if(s.length===0&&!o&&i.fold===void 0)return{parameters:Si(i,a,{rotation:mt,translation:[0,0,0],scale:n.scale}),residual:{rotation:n.rotation,translation:n.translation,scale:1}};if(s.length!==1||o)return{parameters:a,residual:n};const l=Si(i,a,n),u=l[s[0].name],c=zt(n.rotation,u);return{parameters:l,residual:{rotation:n.rotation,translation:[u[0]-c[0],u[1]-c[1],u[2]-c[2]],scale:1}}}function Je(e){return(e[0]+e[1]+e[2])/3}const il=`// Point light — delta light sampler (§6.1 / reference §6.3). Struct-shaped (the house
// pattern): the struct is the light's record; the generated dispatcher constructs it
// from compile-time literals (hoisted const) and calls the uniform surface over it.
// Delta light: 1/d² falloff is folded into radiance; per-light pdf = 1; no pdf function
// (never hittable, never MIS-queried).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): point_light_sample().
// Depends on: LightSample, LIGHT_DELTA, Point, Spectrum.

LightSample point_light_sample(PointLight l, Point p, vec2 xi) {
    vec3 d = l.position - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.intensity / d2;    // falloff folded in (delta light, §6.1)
    ls.pdf      = 1.0;                 // per-light pdf; selection pdf applied by the dispatcher
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;                  // dispatcher sets the real id
    return ls;
}
`,rl={kind:"point",glsl:il,delta:!0,deltaQuery:{positionRow:"position",intensityRow:"intensity"},authoredParams:[{name:"position",shape:"vec3",required:!0,kind:"point"}],params:[{name:"position",shape:"vec3",kind:"point"},{name:"intensity",shape:"vec3",role:"emission"}],power(e){return Math.max(1e-8,4*Math.PI*Je(e.intensity))},toValues:(e,t)=>({position:e.position,intensity:t}),treeBounds(e){const t=e.position;return{min:[t[0],t[1],t[2]],max:[t[0],t[1],t[2]]}}},al=`// Quad area light — uniform surface sampling, area→solid-angle pdf (§6.1 / reference §6.1).
// Struct-shaped (the house pattern): normal and area are PRECOMPILED struct fields (the
// normal is the SAME compile-time literal geometry's quad bakes — bit-exact one-sided pin).
// ONE-SIDED: emits from the cross(edge1, edge2) side (impl-plan-area-lights pinned deviation);
// the hit-side region_to convention agrees.
// The §6.1 BYTE-MATCH INVARIANT lives here as two ADJACENT functions: quad_light_pdf must
// mirror quad_light_sample's density exactly — same struct, same file, same math.
// Pitfall 1: radiance carries NO 1/d² — the falloff IS the d²/(A·cosθ) measure (double-falloff bug).
// Pitfall 2: back-face samples/queries return pdf = 0 (the old pdf=1,radiance=0 poisons MIS).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): quad_light_sample(), quad_light_pdf().

LightSample quad_light_sample(QuadLight l, Point p, vec2 xi) {
    Point q = l.corner + xi.x * l.edge1 + xi.y * l.edge2;
    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.radiance;               // NO distance falloff (§6.1)
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // dispatcher sets the real id

    float cos_l = dot(l.normal, -ls.wi);    // emitter-side cosine
    if (cos_l <= 0.0) { ls.pdf = 0.0; return ls; }   // behind the emitter: invalid sample

    // THE measure conversion: pdf_area = 1/A, converted to solid angle at p (§6.1).
    ls.pdf = d2 / (l.area * cos_l);
    return ls;
}

// The MIS density with which quad_light_sample(l, p, ·) would have produced direction wi
// toward the hit point light_p — MUST mirror the sampler above (§6.1). Back side: 0.
float quad_light_pdf(QuadLight l, Point p, Point light_p, Direction wi) {
    float cos_l = dot(l.normal, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (l.area * cos_l);
}
`;function di(e,t){return Math.hypot(...Gi(e,t))}const sl={kind:"quad",glsl:al,delta:!1,authoredParams:[{name:"corner",shape:"vec3",required:!0,kind:"point"},{name:"edge1",shape:"vec3",required:!0,kind:"vector"},{name:"edge2",shape:"vec3",required:!0,kind:"vector"}],params:[{name:"corner",shape:"vec3",kind:"point"},{name:"edge1",shape:"vec3",kind:"vector"},{name:"edge2",shape:"vec3",kind:"vector"},{name:"radiance",shape:"vec3",role:"emission"}],derivedFields:[{name:"normal",kind:"direction",shape:"vec3"},{name:"area",kind:"area",shape:"number"}],derivedCtorFields(e){const t=e.edge1,n=e.edge2;return[xa(t,n),di(t,n)]},power(e){return Math.max(1e-8,Math.PI*di(e.edge1,e.edge2)*Je(e.radiance))},toValues:(e,t)=>({corner:e.corner,edge1:e.edge1,edge2:e.edge2,radiance:t}),region:{primitive:"quad",parameters:e=>({corner:e.corner,edge1:e.edge1,edge2:e.edge2})},valuesFromRegion:(e,t)=>({corner:e.corner,edge1:e.edge1,edge2:e.edge2,radiance:t}),validateAuthored(e){return di(e.edge1,e.edge2)<1e-8?["quad edges are parallel or near-parallel — area |edge1 × edge2| must be >= 1e-8"]:[]},treeBounds(e){const t=e.corner,n=e.edge1,i=e.edge2,r=[1/0,1/0,1/0],a=[-1/0,-1/0,-1/0];for(const[s,o]of[[0,0],[1,0],[0,1],[1,1]])for(let l=0;l<3;l++){const u=t[l]+s*n[l]+o*i[l];u<r[l]&&(r[l]=u),u>a[l]&&(a[l]=u)}return{min:r,max:a}}},ol=`// Sphere area light — VISIBLE-CONE sampling, pdf directly in solid angle (§6.1 / reference §6.2).
// Struct-shaped (the house pattern). The §6.1 BYTE-MATCH INVARIANT lives here as two
// ADJACENT functions: sphere_light_pdf mirrors the sampler's cone density exactly.
// Pitfall 3: cone sampling, NOT uniform-surface (the old sphere-light.glsl wasted half its
// samples on the back hemisphere). p inside the light: pdf = 0 punt — OPEN; pbrt falls back to
// uniform-area sampling there (deferred).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): sphere_light_sample(), sphere_light_pdf().
//
// PRECISION (Sep 25 2026): for a small or distant sphere, 1 − cosθmax computed as
// 1 − sqrt(1 − sin²θmax) keeps almost no bits (f32: ±12% at sin²θmax = 1e-6, i.e. r/d = 1e-3
// — an ember in a cloud), and that number IS the pdf, so the light was biased. Everything below
// uses forms without cancellation: 1 − cosθmax = sin²θmax / (1 + cosθmax); the sampled polar
// angle via w = 1 − cosθ = u·(1 − cosθmax) and sin²θ = w·(2 − w) (the old cosθ = 1 − u·(…)
// then sin²θ = 1 − cos²θ quantized small cones onto a few rings); and the distance to the
// sphere as the robust near root (sphere_intersect's form). The pdf mirror uses the same
// expression, so the §6.1 byte match holds.

// 1 − cosθmax for the cone subtending the sphere from a point at squared distance dc2.
float sphere_light_one_minus_cos_max(float r, float dc2) {
    float sin2_max = r * r / dc2;
    return sin2_max / (1.0 + sqrt(max(0.0, 1.0 - sin2_max)));
}

LightSample sphere_light_sample(SphereLight l, Point p, vec2 xi) {
    vec3 to_c = l.center - p;
    float dc2 = dot(to_c, to_c);

    LightSample ls;
    ls.radiance = l.radiance;               // NO distance falloff (§6.1)
    ls.flags    = 0u;
    ls.light_id = -1;                       // dispatcher sets the real id

    if (dc2 <= l.radius * l.radius) {       // p inside the light: degenerate, punt (OPEN)
        ls.wi = Direction(0.0, 1.0, 0.0);
        ls.distance = 1.0;
        ls.pdf = 0.0;
        return ls;
    }

    // Sample the cone of directions subtending the sphere — pdf is DIRECTLY solid-angle.
    float omc_max  = sphere_light_one_minus_cos_max(l.radius, dc2);
    float w_t      = xi.x * omc_max;                    // 1 − cosθ, uniform in the cone
    float cos_t    = 1.0 - w_t;
    float sin_t    = sqrt(max(0.0, w_t * (2.0 - w_t)));
    float phi      = TWO_PI * xi.y;

    vec3 w = to_c * inversesqrt(dc2);
    vec3 t, b;
    build_basis(w, t, b);
    ls.wi  = normalize(t * (sin_t * cos(phi)) + b * (sin_t * sin(phi)) + w * cos_t);
    ls.pdf = 1.0 / (TWO_PI * omc_max);                  // uniform-cone solid-angle pdf

    // Distance to the sphere along wi: the near root, real by the cone construction (up to
    // rounding — hence the max), in the robust form (c/q with the perpendicular discriminant).
    float proj = dot(to_c, ls.wi);
    vec3 perp  = to_c - proj * ls.wi;
    float disc = max(0.0, l.radius * l.radius - dot(perp, perp));
    ls.distance = (dc2 - l.radius * l.radius) / (proj + sqrt(disc));
    return ls;
}

// The MIS cone density — depends only on p (mirrors the sampler above, §6.1); inside the
// sphere returns 0, matching the sampler's punt. light_p/wi unused (uniform pdf signature).
float sphere_light_pdf(SphereLight l, Point p, Point light_p, Direction wi) {
    vec3 to_c = l.center - p;
    float dc2 = dot(to_c, to_c);
    if (dc2 <= l.radius * l.radius) return 0.0;   // inside: sampler punts too
    return 1.0 / (TWO_PI * sphere_light_one_minus_cos_max(l.radius, dc2));
}
`,ll={kind:"sphere",glsl:ol,delta:!1,authoredParams:[{name:"position",shape:"vec3",required:!0,kind:"point"},{name:"radius",shape:"number",required:!0,kind:"length",constraint:{kind:"positive"}}],params:[{name:"center",shape:"vec3",kind:"point"},{name:"radius",shape:"number",kind:"length"},{name:"radiance",shape:"vec3",role:"emission"}],power(e){const t=e.radius;return Math.max(1e-8,Math.PI*4*Math.PI*t*t*Je(e.radiance))},toValues:(e,t)=>({center:e.position,radius:e.radius,radiance:t}),region:{primitive:"sphere",parameters:e=>({center:e.position,radius:e.radius})},valuesFromRegion:(e,t)=>({center:e.center,radius:e.radius,radiance:t}),treeBounds(e){const t=e.center,n=e.radius;return{min:[t[0]-n,t[1]-n,t[2]-n],max:[t[0]+n,t[1]+n,t[2]+n]}}},cl=`// Disk area light — CONCENTRIC uniform-area sampling, area→solid-angle pdf (§6.1;
// pbrt-v4 Disk::Sample / SampleUniformDiskConcentric — better stratification than the
// √u polar map under pcg4d and future low-discrepancy samplers).
// Struct-shaped (the house pattern). The §6.1 BYTE-MATCH INVARIANT lives here as two
// ADJACENT functions: disk_light_pdf mirrors the sampler's density exactly — A = π·r²
// is computed IDENTICALLY inline in both (one multiply; no derived field needed, unlike
// quad's |cross|). ONE-SIDED: emits from the +normal side; l.normal is the SAME
// unitVec3-normalized value the geometry disk's struct carries (the one-sided pin).
// Pitfall 1: radiance carries NO 1/d² — the falloff IS the d²/(A·cosθ) measure.
// Pitfall 2: back-face samples/queries return pdf = 0 (pdf=1,radiance=0 poisons MIS).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): disk_light_sample(), disk_light_pdf().
// Depends on: concentric_disk + build_basis (core math).

LightSample disk_light_sample(DiskLight l, Point p, vec2 xi) {
    vec3 t, b;
    build_basis(l.normal, t, b);
    vec2 u = l.radius * concentric_disk(xi);
    Point q = l.center + u.x * t + u.y * b;
    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.radiance;               // NO distance falloff (§6.1)
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // dispatcher sets the real id

    float cos_l = dot(l.normal, -ls.wi);    // emitter-side cosine
    if (cos_l <= 0.0) { ls.pdf = 0.0; return ls; }   // behind the emitter: invalid sample

    // THE measure conversion: pdf_area = 1/(π r²), converted to solid angle at p (§6.1).
    ls.pdf = d2 / (PI * l.radius * l.radius * cos_l);
    return ls;
}

// The MIS density with which disk_light_sample(l, p, ·) would have produced direction wi
// toward the hit point light_p — MUST mirror the sampler above (§6.1). Back side: 0.
float disk_light_pdf(DiskLight l, Point p, Point light_p, Direction wi) {
    float cos_l = dot(l.normal, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (PI * l.radius * l.radius * cos_l);
}
`,dl={kind:"disk",glsl:cl,delta:!1,authoredParams:[{name:"position",shape:"vec3",required:!0,kind:"point"},{name:"radius",shape:"number",required:!0,kind:"length",constraint:{kind:"positive"}},{name:"normal",shape:"vec3",required:!1,kind:"direction",default:[0,1,0],constraint:{kind:"min-length",value:1e-8}}],params:[{name:"center",shape:"vec3",kind:"point"},{name:"radius",shape:"number",kind:"length"},{name:"normal",shape:"vec3",kind:"direction"},{name:"radiance",shape:"vec3",role:"emission"}],power(e){const t=e.radius;return Math.max(1e-8,Math.PI*Math.PI*t*t*Je(e.radiance))},toValues:(e,t)=>({center:e.position,radius:e.radius,normal:jt(e.normal),radiance:t}),region:{primitive:"disk",parameters:e=>({center:e.position,radius:e.radius,normal:e.normal})},valuesFromRegion:(e,t)=>({center:e.center,radius:e.radius,normal:e.normal,radiance:t}),treeBounds(e){const t=e.center,n=e.radius;return{min:[t[0]-n,t[1]-n,t[2]-n],max:[t[0]+n,t[1]+n,t[2]+n]}}},ul=`// Spot light — delta light with a smooth cone falloff (transcribed from pbrt-v4
// SpotLight: I(w) = I · smoothstep(cosFalloffEnd, cosFalloffStart, cosθ)). Struct-shaped
// (the house pattern). Delta: 1/d² AND the falloff fold into radiance; per-light pdf = 1;
// no pdf function (never hittable, never MIS-queried). ANISOTROPIC delta — deliberately
// declares NO deltaQuery fact: the equiangular estimate consumes a queried intensity
// directly, and an on-axis value would bias it (the Validator rejects spot under
// 'equiangular'; a direction-dependent query is the deferred fix).
// cos_falloff_start > cos_falloff_end strictly (Validator: falloffStart < angle —
// smoothstep is undefined at equal edges).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): spot_light_sample().
// Depends on: LightSample, LIGHT_DELTA, Point, Spectrum.

LightSample spot_light_sample(SpotLight l, Point p, vec2 xi) {
    vec3 d = l.position - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    // Emission direction is -wi; the cone falloff rides the axis cosine.
    float cos_theta = dot(l.direction, -ls.wi);
    float falloff = smoothstep(l.cos_falloff_end, l.cos_falloff_start, cos_theta);
    ls.radiance = l.intensity * (falloff / d2);   // falloff + 1/d² folded (delta, §6.1)
    ls.pdf      = 1.0;                 // per-light pdf; selection pdf applied by the dispatcher
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;                  // dispatcher sets the real id
    return ls;
}
`,hl={kind:"spot",glsl:ul,delta:!0,authoredParams:[{name:"position",shape:"vec3",required:!0,kind:"point"},{name:"direction",shape:"vec3",required:!0,kind:"direction",constraint:{kind:"min-length",value:1e-8}},{name:"angle",shape:"number",required:!0,kind:"angle",constraint:{kind:"positive"}},{name:"falloffStart",shape:"number",required:!1,kind:"angle"}],params:[{name:"position",shape:"vec3",kind:"point"},{name:"direction",shape:"vec3",kind:"direction"},{name:"cos_falloff_start",shape:"number",kind:"angle"},{name:"cos_falloff_end",shape:"number",kind:"angle"},{name:"intensity",shape:"vec3",role:"emission"}],power(e){const t=e.cos_falloff_start,n=e.cos_falloff_end;return Math.max(1e-8,2*Math.PI*(1-t+(t-n)/2)*Je(e.intensity))},toValues:(e,t)=>{const n=e.angle,i=e.falloffStart??.8*n;return{position:e.position,direction:jt(e.direction),cos_falloff_start:Math.cos(i),cos_falloff_end:Math.cos(n),intensity:t}},validateAuthored(e){const t=[],n=e.angle;n>=Math.PI&&t.push("spot angle (outer cone half-angle, radians) must be in (0, π)");const i=e.falloffStart;return i!==void 0&&(!(i>0)||i>=n)&&t.push("spot falloffStart must be in (0, angle) — a hard edge (falloffStart = angle) is smoothstep-undefined; use a thin band instead"),t},treeBounds(e){const t=e.position;return{min:[t[0],t[1],t[2]],max:[t[0],t[1],t[2]]}}},ml=`// Mesh area light (fable-mesh-lights) — the family's first DATA-DRIVEN kind: uniform-area
// sampling over a triangle mesh via a cumulative-area CDF texture. Struct rows (generated):
// radiance (Le), area (WORLD total — the identity-free pdf's one constant), triCount.
// Rail v2 (fable-data-rail): reads the shared index channel (tbase = the mesh's index
// region), the WORLD-position bake (a \`vertices\`-channel region at wposBase), and the
// normalized cumulative world-area CDF (a \`records\`-channel region at cdfBase; one texel
// per triangle, BVH-reordered order — the ONE order truth). All bases are baked literal
// args from the ledger.
// ONE-SIDED: emits from the cross(b−a, c−a) side (the quad pin; similarity placement with
// s > 0 and det R = +1 preserves the authored winding, so the hit side agrees).
// The §6.1 BYTE-MATCH INVARIANT: mesh_light_pdf mirrors mesh_light_sample's density —
// uniform-area over the union makes it INDEPENDENT of which triangle: d²/(A_total·cosθ).
// Pitfall 1: radiance carries NO 1/d². Pitfall 2: back-face samples/queries → pdf = 0.
// METRIC EXEMPTION (trace-loop contract): raw dot() — Euclidean closed forms (§5.3).
// Depends on: data_texel1d (glsl/core/data_texture.glsl).
// Provides: mesh_light_sample(), mesh_light_pdf().

LightSample mesh_light_sample(MeshLight l, sampler2D idxTex, sampler2D wposTex, sampler2D cdfTex, int tbase, int wposBase, int cdfBase, int triCount, Point p, vec2 xi) {
    // Binary search the normalized cumulative-area CDF: smallest tri with cdf[tri] > xi.x.
    // STRICTLY greater: a zero-area triangle has cdf[k] = cdf[k−1] and so can never be picked
    // (with >=, ξ = 0 picked triangle 0 whatever its area — a degenerate one normalized a zero
    // vector into a NaN sample that stuck in the pixel).
    int lo = 0, hi = triCount - 1;
    while (lo < hi) {
        int mid = (lo + hi) / 2;
        if (texelFetch(cdfTex, data_texel1d(uint(cdfBase + mid)), 0).x <= xi.x) lo = mid + 1;
        else hi = mid;
    }
    int tri = lo;
    // Rescale xi.x within the triangle's CDF span (pitfall 4: never reuse the selection
    // random raw — recover a fresh stratified coordinate).
    float c0 = tri > 0 ? texelFetch(cdfTex, data_texel1d(uint(cdfBase + tri - 1)), 0).x : 0.0;
    float c1 = texelFetch(cdfTex, data_texel1d(uint(cdfBase + tri)), 0).x;
    float xr = clamp((xi.x - c0) / max(c1 - c0, 1.0e-12), 0.0, 0.9999999);

    // Uniform point in the triangle (the sqrt trick), on WORLD vertices.
    uvec3 t = uvec3(texelFetch(idxTex, data_texel1d(uint(tbase + tri)), 0).xyz);
    vec3 a = texelFetch(wposTex, data_texel1d(uint(wposBase) + t.x), 0).xyz;
    vec3 b = texelFetch(wposTex, data_texel1d(uint(wposBase) + t.y), 0).xyz;
    vec3 c = texelFetch(wposTex, data_texel1d(uint(wposBase) + t.z), 0).xyz;
    float su = sqrt(xr);
    Point q = a * (1.0 - su) + b * (su * (1.0 - xi.y)) + c * (su * xi.y);

    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.radiance;               // NO distance falloff (§6.1)
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // dispatcher sets the real id

    vec3 gn = cross(b - a, c - a);          // outward by winding (one-sided pin)
    float cos_l = dot(normalize(gn), -ls.wi);
    // Behind the face, or a triangle degenerate in f32 (a zero cross product normalizes to
    // NaN, and NaN fails every comparison): an invalid sample either way.
    if (!(cos_l > 0.0)) { ls.pdf = 0.0; return ls; }

    // Uniform-area over the WHOLE mesh: pdf_area = 1/A_total, converted to solid angle.
    ls.pdf = d2 / (l.area * cos_l);
    return ls;
}

// The MIS density with which mesh_light_sample(l, p, ·) would have produced wi toward the
// hit point — uniform-area makes it triangle-identity-FREE: only the hit geometry + the
// baked total area. light_n must be the hit triangle's GEOMETRIC normal (Hit.ng), the
// normal the sampler uses; a smooth mesh's interpolated shading normal would give a
// different cosine, and the MIS weights would no longer sum to 1.
float mesh_light_pdf(MeshLight l, Point p, Point light_p, Direction light_n, Direction wi) {
    float cos_l = dot(light_n, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (l.area * cos_l);
}
`,pl={kind:"mesh",glsl:ml,delta:!1,authoredParams:[],params:[{name:"radiance",shape:"vec3",role:"emission"},{name:"area",shape:"number",kind:"area"}],power(e){return Math.max(1e-8,Math.PI*e.area*Je(e.radiance))},treeBounds:"data",toValues:()=>{throw new Error("mesh lights are not authored directly (unreachable: validateAuthored rejects '{ kind: 'mesh' }')")},validateAuthored:()=>["mesh lights are not authored as light records — set `sampleAsLight` (or leave it on) on an emissive material used by a mesh OBJECT (fable-mesh-lights §1)"]};function fl(e,t,n){let i=0;for(let r=0;r<t.length;r+=3){const a=t[r]*3,s=t[r+1]*3,o=t[r+2]*3,l=e[s]-e[a],u=e[s+1]-e[a+1],c=e[s+2]-e[a+2],d=e[o]-e[a],h=e[o+1]-e[a+1],m=e[o+2]-e[a+2],p=u*m-c*h,g=c*d-l*m,x=l*h-u*d;i+=Math.hypot(p,g,x)/2}return i*n*n}function gl(e,t,n){const i=e.positions.length/3,r=new Float32Array(i*3);for(let c=0;c<i;c++){const d=Qn(t,[e.positions[c*3],e.positions[c*3+1],e.positions[c*3+2]]);r[c*3]=d[0],r[c*3+1]=d[1],r[c*3+2]=d[2]}const a=n.length/3,s=new Float64Array(a);let o=0;for(let c=0;c<a;c++){const d=n[c*3]*3,h=n[c*3+1]*3,m=n[c*3+2]*3,p=r[h]-r[d],g=r[h+1]-r[d+1],x=r[h+2]-r[d+2],v=r[m]-r[d],b=r[m+1]-r[d+1],y=r[m+2]-r[d+2];s[c]=Math.hypot(g*y-x*b,x*v-p*y,p*b-g*v)/2,o+=s[c]}const l=new Float32Array(a);let u=0;for(let c=0;c<a;c++)u+=s[c],l[c]=o>0?u/o:(c+1)/a;return a>0&&(l[a-1]=1),{wpos:r,cdf:l}}const vl=`// Directional (distant) light — the delta-in-DIRECTION class's first occupant
// (impl-plan-directional-beam): uniform irradiance E from a fixed direction — the sun.
// Delta light: never hittable, per-light pdf = 1, MIS weight 1 (§6.4). NOTHING folds
// into radiance — a distant source has no 1/d² and no angular falloff; \`irradiance\` is
// E (W/m², measured ⊥ to the propagation direction — B2's ladder, the delta-direction
// rung) and the BSDF's cosine supplies surface obliquity as always. distance = MAX_DIST,
// like the environment (sampler_cdf.glsl): the sun sits at the far clip, the declared
// scene-scale truncation — geometry and an ambient medium beyond MAX_DIST are cut. (Until
// Sep 25 2026 it was a 1e20 sentinel, so any ambient medium extinguished the sun completely
// while the sky beside it was attenuated over MAX_DIST, and occluders past the clip could
// shadow it; witness \`sun-haze\`.)
// ANISOTROPIC delta — deliberately NO deltaQuery fact (there is no position to place
// the equiangular pivot at; the Validator rejects under 'equiangular', spot's path).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): directional_light_sample().
// Depends on: LightSample, LIGHT_DELTA, Point, Spectrum.

LightSample directional_light_sample(DirectionalLight l, Point p, vec2 xi) {
    LightSample ls;
    ls.wi       = -l.direction;    // direction = PROPAGATION (spot's convention); wi points back at the source
    ls.distance = MAX_DIST;        // the far clip, as for the environment
    ls.radiance = l.irradiance;    // nothing folds (no falloff; transmittance is the walker's job)
    ls.pdf      = 1.0;             // per-light pdf; selection pdf applied by the dispatcher
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;              // dispatcher sets the real id
    return ls;
}
`,_l={kind:"directional",glsl:vl,delta:!0,authoredParams:[{name:"direction",shape:"vec3",required:!0,kind:"direction",constraint:{kind:"min-length",value:1e-8}}],params:[{name:"direction",shape:"vec3",kind:"direction"},{name:"irradiance",shape:"vec3",role:"emission"}],power(e,t){const n=t?.worldRadius??10;return Math.max(1e-8,Math.PI*n*n*Je(e.irradiance))},toValues:(e,t)=>({direction:jt(e.direction),irradiance:t})},bl=`// Beam light — collimated finite-cross-section source: the honest laser
// (impl-plan-directional-beam). The delta² idealization (delta in position AND
// direction) is unbuildable in an unbiased tracer — its single-scatter visibility is
// supported on a measure-zero set (eye line × beam line; the degeneracy behind the
// photon-beams blur kernel) — so the beam is a disk APERTURE (\`position\` = center,
// \`radius\`) emitting delta-in-direction: from any point p inside the forward cylinder
// exactly one emitted ray arrives, and the sample is a pure EVALUATION (no RNG read).
// Delta light: never hittable, per-light pdf = 1, MIS weight 1 (§6.4). NOTHING folds
// into radiance — collimation means transmittance is the ONLY attenuation, and the
// shadow walker supplies it: the shadow target is the aperture point p − s·direction,
// so occluders and media BETWEEN aperture and p attenuate, nothing behind blocks, and
// occlusion is what terminates the beam (no range parameter — a laser stops at the
// wall). Outside the cylinder: pdf = 0, the NEE techniques' existing invalid-sample
// guard (\`if (ls.pdf <= 0.0) return;\` at both the surface and medium sites).
// The visible-beam-in-fog shot needs no new machinery: distance sampling puts a medium
// vertex on the eye ray; vertices landing inside the cylinder connect. v1 noise
// ceiling (plan P7): vertex placement ignores beam proximity — tight beams in thin fog
// firefly at low spp; the beam-segment mediumLightSampling technique is the deferred fix.
// v1 cross-section is a HARD-EDGED disk (exact witness numbers); Gaussian profile = one
// deferred row. ANISOTROPIC delta — no deltaQuery fact (equiangular rejects, spot's path).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): beam_light_sample().
// Depends on: LightSample, LIGHT_DELTA, Point, Spectrum.

LightSample beam_light_sample(BeamLight l, Point p, vec2 xi) {
    LightSample ls;
    vec3  rel    = p - l.position;
    float s      = dot(rel, l.direction);              // axial distance along the beam
    vec3  radial = rel - s * l.direction;
    if (s <= 0.0 || dot(radial, radial) > l.radius * l.radius) {
        ls.pdf = 0.0;                                  // outside the forward cylinder: invalid sample
        return ls;
    }
    ls.wi       = -l.direction;                        // back toward the aperture
    ls.distance = s;                                   // shadow target = the aperture point p - s*direction
    ls.radiance = l.irradiance;                        // nothing folds: collimated (T is the walker's job)
    ls.pdf      = 1.0;                                 // per-light pdf; selection pdf applied by the dispatcher
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;                                  // dispatcher sets the real id
    return ls;
}
`,yl={kind:"beam",glsl:bl,delta:!0,authoredParams:[{name:"position",shape:"vec3",required:!0,kind:"point"},{name:"direction",shape:"vec3",required:!0,kind:"direction",constraint:{kind:"min-length",value:1e-8}},{name:"radius",shape:"number",required:!0,kind:"length",constraint:{kind:"positive"}}],params:[{name:"position",shape:"vec3",kind:"point"},{name:"direction",shape:"vec3",kind:"direction"},{name:"radius",shape:"number",kind:"length"},{name:"irradiance",shape:"vec3",role:"emission"}],power(e){const t=e.radius;return Math.max(1e-8,Math.PI*t*t*Je(e.irradiance))},toValues:(e,t)=>({position:e.position,direction:jt(e.direction),radius:e.radius,irradiance:t})},wl=`// Soft beam — a disk aperture emitting into a CONE (half-angle δ): the finite-
// divergence laser (fable-emitter-profiles.md v0; the delta \`beam\` kind's hittable
// sibling). This kind exists to make concentrated light REACHABLE through specular
// chains: unlike the delta beam (zero solid angle — BSDF sampling can never score it),
// a soft beam is an ordinary HITTABLE area emitter, so eye paths through arbitrary
// curved mirrors/glass terminate on the aperture-within-cone and score, the way area
// lights work through glass today. The declared variance law: chance-hit probability
// through a chain scales with the cone's solid angle — δ → 0 recovers the delta
// beam's unsampleable limit continuously (authored δ is physics: real lasers diverge).
//
// Structure = the disk light with TWO changes (concentric sampling, area→solid-angle
// pdf, §6.1 byte-match as adjacent functions — all inherited):
//   1. The axis IS the one-sided normal (rows: direction, no separate normal).
//   2. The CONE GATE multiplies RADIANCE ONLY — the pdf stays the pure geometric
//      measure (pitfall: gating the pdf would poison MIS; an out-of-cone sample is a
//      valid sample of zero radiance). The SAME step(cos_divergence, axis·ω) formula
//      gates the hit-side emission dispatch via the descriptor's emissionCone fact —
//      one profile truth, two readers (pt ≡ pt-nee).
// \`radiance\` is Le INSIDE the cone (B2: area kinds author Le); irradiance across the
// aperture is E = Le·π·sin²δ, power Φ = Le·π²·r²·sin²δ.
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows — A1): softbeam_light_sample(), softbeam_light_pdf().
// Depends on: concentric_disk + build_basis (core math).

LightSample softbeam_light_sample(SoftbeamLight l, Point p, vec2 xi) {
    vec3 t, b;
    build_basis(l.direction, t, b);
    vec2 u = l.radius * concentric_disk(xi);
    Point q = l.position + u.x * t + u.y * b;
    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // dispatcher sets the real id

    float cos_l = dot(l.direction, -ls.wi); // emitter-side cosine (axis = one-sided normal)
    if (cos_l <= 0.0) { ls.pdf = 0.0; ls.radiance = SPECTRUM_ZERO; return ls; }

    // Cone gate on radiance; measure conversion identical to the disk light.
    ls.radiance = l.radiance * step(l.cos_divergence, cos_l);
    ls.pdf = d2 / (PI * l.radius * l.radius * cos_l);
    return ls;
}

// MIS density mirror (§6.1) — geometric only, cone-blind BY DESIGN: it mirrors the
// SAMPLER's density (which samples the whole disk), not the radiance support.
float softbeam_light_pdf(SoftbeamLight l, Point p, Point light_p, Direction wi) {
    float cos_l = dot(l.direction, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (PI * l.radius * l.radius * cos_l);
}
`,xl={kind:"softbeam",glsl:wl,delta:!1,authoredParams:[{name:"position",shape:"vec3",required:!0,kind:"point"},{name:"direction",shape:"vec3",required:!0,kind:"direction",constraint:{kind:"min-length",value:1e-8}},{name:"radius",shape:"number",required:!0,kind:"length",constraint:{kind:"positive"}},{name:"divergence",shape:"number",required:!0,kind:"angle",constraint:{kind:"positive"}}],params:[{name:"position",shape:"vec3",kind:"point"},{name:"direction",shape:"vec3",kind:"direction"},{name:"radius",shape:"number",kind:"length"},{name:"cos_divergence",shape:"number",kind:"angle"},{name:"radiance",shape:"vec3",role:"emission"}],power(e){const t=e.radius,n=e.cos_divergence;return Math.max(1e-8,Math.PI*Math.PI*t*t*(1-n*n)*Je(e.radiance))},toValues:(e,t)=>({position:e.position,direction:jt(e.direction),radius:e.radius,cos_divergence:Math.cos(e.divergence),radiance:t}),region:{primitive:"disk",parameters:e=>({center:e.position,radius:e.radius,normal:e.direction})},emissionCone:e=>({direction:e.direction,cosDivergence:e.cos_divergence}),validateAuthored(e){return e.divergence>=Math.PI/2?["softbeam divergence (cone half-angle, radians) must be in (0, π/2) — a hemispherical emitter is a disk light; δ = 0 is the delta beam kind"]:[]},treeBounds(e){const t=e.position,n=e.radius;return{min:[t[0]-n,t[1]-n,t[2]-n],max:[t[0]+n,t[1]+n,t[2]+n]}}},Y={point:rl,quad:sl,sphere:ll,disk:dl,spot:hl,mesh:pl,directional:_l,beam:yl,softbeam:xl},Cn="power",fr={power:{id:"power"},uniform:{id:"uniform"},bvh:{id:"bvh"}};function Ta(e,t){const n={...t};for(const i of e.authoredParams)n[i.name]===void 0&&i.default!==void 0&&(n[i.name]=i.default);return n}function El(e){const t=Y[e];if(t===void 0)throw new Error(`light table: unregistered kind '${e}'`);let n=0;for(const i of t.params)n+=i.shape==="number"?1:3;for(const i of t.derivedFields??[])n+=i.shape==="number"?1:3;return n}function Jn(e){const t=new Set(e),n=Object.keys(Y).filter(a=>t.has(a)),i=new Map(n.map((a,s)=>[a,s]));let r=0;for(const a of n)r=Math.max(r,El(a));return{strideTexels:1+Math.ceil(r/4),codeOf:i,kinds:n}}function Sl(e,t){const n=new Float32Array(e.length*t.strideTexels*4);return e.forEach((i,r)=>{const a=Y[i.kind];if(a===void 0)throw new Error(`light table: unregistered kind '${i.kind}'`);const s=t.codeOf.get(i.kind);if(s===void 0)throw new Error(`light table: kind '${i.kind}' missing from the layout's present set`);const o=r*t.strideTexels*4;n[o]=s;const l=_o(i.emission);l!==null&&(n[o+1]=l[0],n[o+2]=l[1],n[o+3]=l[2]);let u=o+4;const c=(h,m)=>{if(m){const p=h;n[u++]=p[0],n[u++]=p[1],n[u++]=p[2]}else n[u++]=h};for(const h of a.params)c(i.values[h.name],h.shape==="vec3");const d=a.derivedCtorFields?.(i.values)??[];(a.derivedFields??[]).forEach((h,m)=>c(d[m],h.shape==="vec3"))}),n}const Tl=`// Lambert diffuse BRDF — conforms to §3.2 (transcribed from reference-implementations §1).
// Fields read: mp.albedo, mp.emission. Reflection-only, non-delta.
// Provides: lambert_eval(), lambert_sample(), lambert_pdf(), lambert_emission().
// Depends on: MaterialProperties, Hit/Frame, InteractionSample, LOBE_REFLECTION,
//             PI, TWO_PI, SPECTRUM_ZERO.

Spectrum lambert_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    // bare f (§2.2): NO cosine here. Reflection side only (transmission is illegal for Lambert).
    // World-space direction·normal → metric (ambient_dot); Euclidean unpacks to dot.
    if (ambient_dot(wi, hit.frame.n, hit.p) * ambient_dot(wo, hit.frame.n, hit.p) <= 0.0) return SPECTRUM_ZERO;
    return mp.albedo * (1.0 / PI);
}

InteractionSample lambert_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    // Cosine-weighted hemisphere on the side we arrived from. Lambert has one lobe: uc unused.
    Frame f = hit.frame;
    Direction n = ambient_dot(wo, f.n, hit.p) < 0.0 ? -f.n : f.n;
    float cos_theta = sqrt(u.y);
    float sin_theta = sqrt(max(0.0, 1.0 - u.y));
    float phi = TWO_PI * u.x;

    InteractionSample s;
    s.wi     = normalize(f.t * (sin_theta * cos(phi)) + f.b * (sin_theta * sin(phi)) + n * cos_theta);
    s.weight = mp.albedo;                       // (albedo/π)·cos / (cos/π) — exact cancellation (§2.1)
    s.pdf    = cos_theta * (1.0 / PI);
    s.flags  = LOBE_REFLECTION;
    return s;
}

float lambert_pdf(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    float c = ambient_dot(wi, hit.frame.n, hit.p) * sign(ambient_dot(wo, hit.frame.n, hit.p));
    return max(0.0, c) * (1.0 / PI);
}

Spectrum lambert_emission(Direction wo, Hit hit, MaterialProperties mp) {
    return mp.emission;
}
`,Rl={id:"lambert",glsl:Tl,properties:[{name:"albedo",glslType:"Spectrum",role:"reflectance",source:"albedo",default:.8,storage:"field"},{name:"emission",glslType:"Spectrum",role:"emission",source:"emission",default:0,storage:"field"}],albedo:{row:"albedo"},capabilities:{nonDeltaLobes:!0,transmission:!1,support:"hemisphere",emissive:!0}},kl=`// Smooth dielectric BSDF — conforms to §3.2 (transcribed from reference-implementations §2).
// Fields read: mp.transmittance (interface tint; interior absorption is the medium's job, §4.4).
// IORs come from the HIT's regions via ior_of() (§4.1) — media on both sides, not the material.
// Pure delta: eval/pdf return zero (§3.1); transport skips NEE via material_has_nondelta_lobes.
// Provides: dielectric_eval/sample/pdf/emission().
// Depends on: ior_of() (generated), dielectric_fresnel() (core math — SHARED with the rough
//             dielectric, fable-rough-dielectric §4), MaterialProperties, Hit/Frame,
//             InteractionSample, LOBE_*, SPECTRUM_ZERO/ONE, ambient_dot.

Spectrum dielectric_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) { return SPECTRUM_ZERO; } // pure delta
float    dielectric_pdf (Direction wi, Direction wo, Hit hit, MaterialProperties mp) { return 0.0; }
Spectrum dielectric_emission(Direction wo, Hit hit, MaterialProperties mp) { return SPECTRUM_ZERO; }

InteractionSample dielectric_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    // Media on both sides come from the HIT (§4.1), not from the material. The point argument
    // is the GRIN-interface unification (impl-plan-grin-interface): a deflecting region answers
    // with its n(x) evaluated AT THE WALL POINT — Snell/Fresnel with the local index on each
    // side; constant regions ignore p.
    float n_i = ior_of(hit.region_from, hit.p, hit.wl);
    float n_t = ior_of(hit.region_to, hit.p, hit.wl);
    float eta = n_i / n_t;

    Direction n = hit.frame.n;                        // oriented toward region_from (§4.1)
    float cos_i = clamp(ambient_dot(wo, n, hit.p), 1e-6, 1.0);   // > 0 by orientation; clamped at grazing

    float F = dielectric_fresnel(cos_i, eta);

    InteractionSample s;
    if (uc < F) {
        // Reflection branch — TIR is not a special case: it is this branch with F = 1.
        s.wi     = normalize(2.0 * cos_i * n - wo);
        s.weight = SPECTRUM_ONE;                      // F / P(reflect = F) = 1 — exact (§2.1)
        s.pdf    = 0.0;
        s.flags  = LOBE_REFLECTION | LOBE_DELTA;
    } else {
        // Transmission branch.
        float sin2_t = eta * eta * (1.0 - cos_i * cos_i);
        float cos_t  = sqrt(max(0.0, 1.0 - sin2_t));  // sin2_t < 1 guaranteed (else F was 1)
        s.wi     = normalize(-eta * wo + (eta * cos_i - cos_t) * n);

        // THE η² FACTOR — do not omit. Radiance compresses by (n_t/n_i)² crossing into a denser
        // medium; camera paths transport radiance backwards, so throughput carries (n_i/n_t)².
        // The factor cancels on enter+exit round trips — which is why omitting it "looks fine"
        // until a path terminates inside the medium (emitter in glass, camera underwater) and the
        // brightness is silently wrong. F-ETA is the witness: 0.554 correct vs 0.980 without.
        float radiance_scale = (n_i * n_i) / (n_t * n_t);
        s.weight = mp.transmittance * radiance_scale; // (1−F)/P(transmit = 1−F) = 1, × scale & tint
        s.pdf    = 0.0;
        s.flags  = LOBE_TRANSMISSION | LOBE_DELTA;
    }
    return s;
}
`,Al={id:"dielectric",glsl:kl,properties:[{name:"transmittance",glslType:"Spectrum",role:"reflectance",source:"transmittance",default:1,storage:"field"},{name:"ior",glslType:"float",role:"index",source:"ior",default:1.5,storage:"region-table",constraint:{kind:"positive"}}],albedo:{row:"transmittance"},capabilities:{nonDeltaLobes:!1,transmission:!0,support:"sphere",emissive:!1}},$l=`// GGX rough conductor — conforms to §3.2 (transcribed from reference-implementations §7,
// adapted to the (uc, u) sampler split and the ambient_dot metric discipline).
// The distribution machinery (D, Smith G₁, VNDF sampling, the frame maps) is SHARED
// stdlib in glsl/core/microfacet.glsl (fable-rough-dielectric §4) — this file is the
// conductor MODEL: Schlick Fresnel, the reflection lobe, and nothing else.
// Fields read: mp.f0 (normal-incidence reflectance), mp.alpha (DERIVED host-side, D4:
// max(1e-3, roughness²) — the descriptor's \`derived\` declaration; the shader never
// recomputes it). Convention: alpha clamped ≥ 1e-3 — author true mirrors as a delta
// model instead (§3.1); letting alpha→0 here produces fireflies, not a mirror.
// Provides: ggx_eval(), ggx_sample(), ggx_pdf(), ggx_emission().
// Depends on: microfacet_* (core), MaterialProperties, Hit/Frame, InteractionSample,
//             LOBE_REFLECTION, SPECTRUM_ZERO/ONE, ambient_dot, schlick_fresnel (core math).
// The TS twin in ggx.test.ts is the tested ground truth for D/G1/sample/pdf/eval —
// line-for-line transcription, change one change both (§11.3 runs against the twin).

Spectrum ggx_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    vec3 wil = microfacet_to_local(hit.frame, hit.p, wi);
    vec3 wol = microfacet_to_local(hit.frame, hit.p, wo);
    if (wil.z * wol.z <= 0.0) return SPECTRUM_ZERO;         // reflection-only model
    float a = mp.alpha;                                     // derived host-side (D4): max(1e-3, roughness²)
    vec3 h = normalize(wil + wol);
    Spectrum F = schlick_fresnel(mp.f0, abs(dot(wol, h)));
    // bare f (§2.2): D·F·G / (4 cos_i cos_o), NO extra cos_i here
    return F * (microfacet_D(h, a) * microfacet_G1(wil, a) * microfacet_G1(wol, a) / (4.0 * abs(wil.z) * abs(wol.z)));
}

InteractionSample ggx_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    // Single lobe: uc unused (the reflection lobe is certain).
    vec3 wol = microfacet_to_local(hit.frame, hit.p, wo);
    float side = wol.z < 0.0 ? -1.0 : 1.0;                  // canonical side (undone at exit)
    wol *= side;
    float a = mp.alpha;                                     // derived host-side (D4)
    vec3 h = microfacet_sample_vndf(wol, a, u);             // visible microfacet normal (Heitz 2018)

    vec3 wil = reflect(-wol, h);
    InteractionSample s;
    if (wil.z <= 0.0) {                                     // reflected below horizon: dead sample
        s.wi = wo; s.weight = SPECTRUM_ZERO; s.pdf = 0.0; s.flags = LOBE_REFLECTION;
        return s;
    }
    Spectrum F = schlick_fresnel(mp.f0, abs(dot(wol, h)));
    // The VNDF elegance: weight = F · G1(wi) exactly (separable Smith) — D, cosines,
    // and the half-vector jacobian all cancel.
    s.weight = F * microfacet_G1(wil, a);
    // pdf for MIS: VNDF pdf = G1(wo)·D·|wo·h| / cos_o through the jacobian 1/(4|wo·h|):
    s.pdf    = microfacet_G1(wol, a) * microfacet_D(h, a) / (4.0 * abs(wol.z));
    s.flags  = LOBE_REFLECTION;
    s.wi     = microfacet_from_local(hit.frame, wil * side);   // back to arrival side
    return s;
}

float ggx_pdf(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    vec3 wil = microfacet_to_local(hit.frame, hit.p, wi);
    vec3 wol = microfacet_to_local(hit.frame, hit.p, wo);
    if (wil.z * wol.z <= 0.0) return 0.0;
    float a = mp.alpha;                                     // derived host-side (D4)
    vec3 h = normalize(wil + wol);
    // Side-symmetric by construction (G1 uses |z|, D uses z²) — no canonicalization needed.
    return microfacet_G1(wol, a) * microfacet_D(h, a) / (4.0 * abs(wol.z));   // MUST match ggx_sample's pdf — §11.3 checks this
}

Spectrum ggx_emission(Direction wo, Hit hit, MaterialProperties mp) {
    return SPECTRUM_ZERO;                                    // conductor: never emits (capability false)
}
`,Il={id:"ggx",glsl:$l,properties:[{name:"f0",glslType:"Spectrum",role:"reflectance",source:"f0",default:.9,storage:"field"},{name:"roughness",glslType:"float",source:"roughness",default:.5,storage:"field"}],derived:[{name:"alpha",glslType:"float",inputs:["roughness"],fn:e=>Math.max(.001,e.roughness*e.roughness)}],usesMicrofacet:!0,albedo:{row:"f0"},capabilities:{nonDeltaLobes:!0,transmission:!1,support:"hemisphere",emissive:!1}},Ll=`// Rough dielectric — the two-lobe microfacet BSDF (Walter 2007 / pbrt-v4 §9.7),
// transcribed in reference-implementations §7b. Design authority:
// docs/fable-rough-dielectric.md.
//
// The FIRST model that is transmissive AND non-delta: it runs NEE, so its support fact
// (\`support: 'sphere'\`) disarms the light tree's below-horizon cull through the
// generated two-sided light query (§3.1/§3.3). Everything else downstream keys on
// LOBE_TRANSMISSION alone — the walk's current_medium switch, the eta_scale
// accumulation, ray_spawn's far-side escape — so transport needs no arm for this model.
//
// Two house conventions simplify the transcription and must not be "fixed" back toward
// pbrt: (1) hit.frame.n is oriented toward region_from (§4.1), so wo is ALWAYS in the
// upper hemisphere — pbrt's cosTheta_o < 0 side flip has no analogue; (2) IORs come
// from the HIT's regions via ior_of (§4.1), and our eta = n_i/n_t is pbrt's 1/etap, so
// pbrt's \`ft /= Sqr(etap)\` IS our × eta² — the same η² radiance-compression factor the
// smooth dielectric carries (F-ETA is the witness that catches a divergence).
//
// Smith masking is SEPARABLE (G = G1(wo)·G1(wi)), which collapses both sampling weights:
// the reflection lobe's F cancels against the lobe probability F, the transmission
// lobe's (1−F) against (1−F), leaving G1(wi) [× eta² × tint]. If a future edit needs the
// full f·|cos|/pdf quotient at the sampling site, something has drifted.
//
// Fields read: mp.alpha (D4 derived host-side: max(1e-3, roughness²) — the α floor is
// the house convention; author true smooth glass as \`dielectric\`, since a runtime
// delta flip would break the compile-time NEE guard), mp.transmittance (interface tint;
// interior absorption is the medium's job, §4.4). ior is region-indexed.
// Provides: rough_dielectric_eval/sample/pdf/emission().
// Depends on: ior_of() (generated), microfacet_* (core), dielectric_fresnel() (core
//             math), MaterialProperties, Hit/Frame, InteractionSample, LOBE_*,
//             SPECTRUM_ZERO/ONE, ambient_dot.
// The TS twin in rough_dielectric.test.ts is the tested ground truth (§11.3): χ² over
// both lobes, the weight·pdf ≈ eval·|cos| triple on both sides, η²-aware reciprocity.

// Generalized half-direction (pbrt-v4 §9.7): m ∝ wi·etap + wo, faced into the upper
// hemisphere. Returns false when the pair is degenerate or the microfacet is backfacing
// — the shared prologue of eval and pdf, so the two can never disagree about geometry.
bool rough_dielectric_half(vec3 wil, vec3 wol, float eta, out vec3 m) {
    float etap = wil.z > 0.0 ? 1.0 : 1.0 / eta;   // reflection: 1; transmission: n_t/n_i
    m = wil * etap + wol;
    if (dot(m, m) <= 0.0) return false;
    m = normalize(m);
    if (m.z < 0.0) m = -m;
    return dot(m, wil) * wil.z >= 0.0 && dot(m, wol) * wol.z >= 0.0;
}

Spectrum rough_dielectric_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    vec3 wil = microfacet_to_local(hit.frame, hit.p, wi);
    vec3 wol = microfacet_to_local(hit.frame, hit.p, wo);
    if (wol.z <= 0.0 || wil.z == 0.0) return SPECTRUM_ZERO;   // grazing/degenerate
    float n_i = ior_of(hit.region_from, hit.p, hit.wl);
    float n_t = ior_of(hit.region_to, hit.p, hit.wl);
    if (n_i == n_t) return SPECTRUM_ZERO;   // index-matched: pure delta pass-through (see sample)
    float eta = n_i / n_t;
    vec3 m;
    if (!rough_dielectric_half(wil, wol, eta, m)) return SPECTRUM_ZERO;

    float a = mp.alpha;
    float cos_om = clamp(abs(dot(wol, m)), 1e-6, 1.0);
    float F = dielectric_fresnel(cos_om, eta);
    float DG = microfacet_D(m, a) * microfacet_G1(wol, a) * microfacet_G1(wil, a);

    if (wil.z > 0.0) {   // reflection lobe — bare f (§2.2), no cosine here
        return SPECTRUM_ONE * (DG * F / (4.0 * wil.z * wol.z));
    }
    // Transmission lobe (Walter Eq. 21): the change-of-variables denominator, then the
    // η² radiance compression. eta = 1/etap, so (wo·m)/etap = (wo·m)·eta.
    float denom = dot(wil, m) + dot(wol, m) * eta;
    denom *= denom;
    float ft = DG * (1.0 - F) * abs(dot(wil, m) * dot(wol, m) / (wil.z * wol.z * denom));
    return mp.transmittance * (ft * eta * eta);
}

InteractionSample rough_dielectric_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    vec3 wol = microfacet_to_local(hit.frame, hit.p, wo);
    InteractionSample s;
    s.wi = wo; s.weight = SPECTRUM_ZERO; s.pdf = 0.0; s.flags = LOBE_REFLECTION;
    if (wol.z <= 0.0) return s;                       // grazing: the contract's boundary case

    float a = mp.alpha;
    // Media on both sides come from the HIT (§4.1). The point argument is the
    // GRIN-interface unification: a deflecting region answers with its n(x) AT THE WALL.
    float n_i = ior_of(hit.region_from, hit.p, hit.wl);
    float n_t = ior_of(hit.region_to, hit.p, hit.wl);
    float eta = n_i / n_t;

    // Index-matched interface (η = 1, e.g. both sides of a thin sheet, or glass inside
    // glass of the same index): F = 0 and every microfacet refracts wo straight through,
    // so the BSDF collapses to the DELTA pass-through wi = −wo. The microfacet branch below
    // would produce that direction with an infinite pdf — the Jacobian's denominator
    // (wi·m + η wo·m)² is exactly 0 — which becomes NaN in the MIS weight. eval and pdf
    // return 0 at η = 1 (mathematically they are 0 anyway: F = 0 kills reflection and the
    // half-vector test rejects every transmitted pair; the explicit early return removes
    // the fp residue of F), so the delta sample is the whole BSDF. pbrt-v4 does the same.
    // The test compares the two indices, not η against 1: GPU division need not return
    // exactly 1.0 for n/n, and a quotient a hair off 1 would take the microfacet branch.
    if (n_i == n_t) {
        s.wi = -wo;
        s.weight = mp.transmittance;                  // T = 1 − F = 1, and η² = 1
        s.pdf = 0.0;                                  // delta convention (interaction.glsl)
        s.flags = LOBE_TRANSMISSION | LOBE_DELTA;
        return s;
    }

    vec3 m = microfacet_sample_vndf(wol, a, u);       // visible microfacet normal (Heitz 2018)
    float cos_om = clamp(dot(wol, m), 1e-6, 1.0);
    float F = dielectric_fresnel(cos_om, eta);        // TIR is not a special case: it is F = 1

    vec3 wil;
    if (uc < F) {
        wil = reflect(-wol, m);
        if (wil.z <= 0.0) return s;                   // reflected below the horizon: dead sample
        s.weight = SPECTRUM_ONE * microfacet_G1(wil, a);   // F cancels against P(reflect) = F
        s.pdf    = F * microfacet_G1(wol, a) * microfacet_D(m, a) / (4.0 * wol.z);
        s.flags  = LOBE_REFLECTION;
    } else {
        float sin2_t = eta * eta * (1.0 - cos_om * cos_om);
        float cos_t  = sqrt(max(0.0, 1.0 - sin2_t));  // sin2_t < 1 guaranteed (else F was 1)
        wil = normalize(-eta * wol + (eta * cos_om - cos_t) * m);
        if (wil.z >= 0.0) return s;                   // failed to cross: dead sample
        float denom = dot(wil, m) + dot(wol, m) * eta;
        denom *= denom;
        // THE η² FACTOR (eta² = 1/etap²) — do not omit. Radiance compresses by (n_t/n_i)²
        // crossing into a denser medium; camera paths transport backwards, so throughput
        // carries (n_i/n_t)². It cancels on enter+exit round trips, which is why omitting
        // it "looks fine" until a path terminates inside the medium. F-ETA: 0.554 vs 0.980.
        s.weight = mp.transmittance * (microfacet_G1(wil, a) * eta * eta);
        s.pdf    = (1.0 - F) * microfacet_G1(wol, a) * microfacet_D(m, a) * cos_om / wol.z
                 * abs(dot(wil, m)) / denom;          // VNDF density × dwm_dwi
        s.flags  = LOBE_TRANSMISSION;                 // NO LOBE_DELTA — the first such sample
    }
    s.wi = microfacet_from_local(hit.frame, wil);
    return s;
}

float rough_dielectric_pdf(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    vec3 wil = microfacet_to_local(hit.frame, hit.p, wi);
    vec3 wol = microfacet_to_local(hit.frame, hit.p, wo);
    if (wol.z <= 0.0 || wil.z == 0.0) return 0.0;
    float n_i = ior_of(hit.region_from, hit.p, hit.wl);
    float n_t = ior_of(hit.region_to, hit.p, hit.wl);
    if (n_i == n_t) return 0.0;             // index-matched: pure delta pass-through (see sample)
    float eta = n_i / n_t;
    vec3 m;
    if (!rough_dielectric_half(wil, wol, eta, m)) return 0.0;

    float a = mp.alpha;
    float cos_om = clamp(abs(dot(wol, m)), 1e-6, 1.0);
    float F = dielectric_fresnel(cos_om, eta);
    // wi's SIDE decides which lobe could have produced it — the two densities never sum
    // at a single wi. MUST match rough_dielectric_sample's pdf (§11.3 checks this).
    if (wil.z > 0.0) return F * microfacet_G1(wol, a) * microfacet_D(m, a) / (4.0 * wol.z);
    float denom = dot(wil, m) + dot(wol, m) * eta;
    denom *= denom;
    return (1.0 - F) * microfacet_G1(wol, a) * microfacet_D(m, a) * cos_om / wol.z
         * abs(dot(wil, m)) / denom;
}

Spectrum rough_dielectric_emission(Direction wo, Hit hit, MaterialProperties mp) {
    return SPECTRUM_ZERO;                             // never emits (capability false)
}
`,Pl={id:"rough_dielectric",glsl:Ll,properties:[{name:"roughness",glslType:"float",source:"roughness",default:.2,storage:"field"},{name:"transmittance",glslType:"Spectrum",role:"reflectance",source:"transmittance",default:1,storage:"field"},{name:"ior",glslType:"float",role:"index",source:"ior",default:1.5,storage:"region-table",constraint:{kind:"positive"}}],derived:[{name:"alpha",glslType:"float",inputs:["roughness"],fn:e=>Math.max(.001,e.roughness*e.roughness)}],usesMicrofacet:!0,albedo:{row:"transmittance"},capabilities:{nonDeltaLobes:!0,transmission:!0,support:"sphere",emissive:!1}},Ml=`// Perfect specular conductor (mirror) — delta reflection, Schlick Fresnel.
// Fields read: mp.f0 (normal-incidence reflectance — the conductor's color, SHARED with
// ggx by row name+type). Pure delta: eval/pdf return zero (§3.1); transport skips NEE
// via material_has_nondelta_lobes.
// pbrt-v4's smooth-conductor case returns f = F/|cos| with pdf 1 (Conductor BRDF, delta
// convention); our InteractionSample carries weight = f·|cos|/pdf directly, so the delta
// cancellation (§2.1) leaves weight = F exactly. DELIBERATE deviation from pbrt: Schlick
// from f0, not complex-IOR FrComplex — f0 is the house conductor vocabulary (ggx), and
// exact conductor Fresnel in RGB needs spectral η/k data to pay off (later occupant or
// f0-from-(η,k) authoring sugar).
// Provides: mirror_eval(), mirror_sample(), mirror_pdf(), mirror_emission().
// Depends on: MaterialProperties, Hit/Frame, InteractionSample, LOBE_REFLECTION,
//             LOBE_DELTA, SPECTRUM_ZERO/ONE, ambient_dot, schlick_fresnel (core math).

Spectrum mirror_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) { return SPECTRUM_ZERO; } // pure delta
float    mirror_pdf (Direction wi, Direction wo, Hit hit, MaterialProperties mp) { return 0.0; }
Spectrum mirror_emission(Direction wo, Hit hit, MaterialProperties mp) { return SPECTRUM_ZERO; }

InteractionSample mirror_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    // Single delta lobe: uc and u unused. n faces region_from (§4.1) → cos_i > 0 by
    // orientation; clamped at grazing (the dielectric's discipline).
    Direction n = hit.frame.n;
    float cos_i = clamp(ambient_dot(wo, n, hit.p), 1e-6, 1.0);
    Spectrum F = schlick_fresnel(mp.f0, cos_i);

    InteractionSample s;
    s.wi     = normalize(2.0 * cos_i * n - wo);
    s.weight = F;                        // F·|cos|/pdf with the delta cancellation (§2.1)
    s.pdf    = 0.0;
    s.flags  = LOBE_REFLECTION | LOBE_DELTA;
    return s;
}
`,Dl={id:"mirror",glsl:Ml,properties:[{name:"f0",glslType:"Spectrum",role:"reflectance",source:"f0",default:.9,storage:"field"}],albedo:{row:"f0"},capabilities:{nonDeltaLobes:!1,transmission:!1,support:"hemisphere",emissive:!1}},Cl=`// Checker diffuse BRDF — THE FIRST Hit.uv READER (impl-plan-blackbody-uv): Lambert
// transport (transcribed — same cosine sampling, same exact weight cancellation) with
// the albedo PROCEDURAL in the surface parameterization:
//   albedo(uv) = mix(albedo_a, albedo_b, checker(uv · scale)).
// Fields read: mp.albedo_a, mp.albedo_b, mp.uv_scale.
// NOTE the chart it makes visible: Hit.uv is today the PLACEHOLDER planar xz chart
// (structs.glsl UV_PLANAR_SCALE) — every writer uses it; a real per-primitive uv chart
// is the ledgered follow-up this occupant exists to force (audit F3 disposition).
// Provides: checker_eval(), checker_sample(), checker_pdf(), checker_emission().
// Depends on: MaterialProperties, Hit/Frame, InteractionSample, LOBE_REFLECTION,
//             PI, TWO_PI, SPECTRUM_ZERO, ambient_dot.

Spectrum checker_albedo(Hit hit, MaterialProperties mp) {
    vec2 c = floor(hit.uv * mp.uv_scale);
    float k = mod(c.x + c.y, 2.0);   // 0/1 alternating cells
    return mix(mp.albedo_a, mp.albedo_b, k);
}

Spectrum checker_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    // bare f (§2.2): NO cosine here. Reflection side only (the Lambert discipline).
    if (ambient_dot(wi, hit.frame.n, hit.p) * ambient_dot(wo, hit.frame.n, hit.p) <= 0.0) return SPECTRUM_ZERO;
    return checker_albedo(hit, mp) * (1.0 / PI);
}

InteractionSample checker_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    // Cosine-weighted hemisphere on the side we arrived from; one lobe, uc unused.
    Frame f = hit.frame;
    Direction n = ambient_dot(wo, f.n, hit.p) < 0.0 ? -f.n : f.n;
    float cos_theta = sqrt(u.y);
    float sin_theta = sqrt(max(0.0, 1.0 - u.y));
    float phi = TWO_PI * u.x;

    InteractionSample s;
    s.wi     = normalize(f.t * (sin_theta * cos(phi)) + f.b * (sin_theta * sin(phi)) + n * cos_theta);
    s.weight = checker_albedo(hit, mp);         // (albedo/π)·cos / (cos/π) — exact cancellation (§2.1)
    s.pdf    = cos_theta * (1.0 / PI);
    s.flags  = LOBE_REFLECTION;
    return s;
}

float checker_pdf(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    float c = ambient_dot(wi, hit.frame.n, hit.p) * sign(ambient_dot(wo, hit.frame.n, hit.p));
    return max(0.0, c) * (1.0 / PI);
}

Spectrum checker_emission(Direction wo, Hit hit, MaterialProperties mp) {
    return SPECTRUM_ZERO;   // never emits (capability false)
}
`,Nl={id:"checker",glsl:Cl,properties:[{name:"albedo_a",glslType:"Spectrum",role:"reflectance",source:"albedo_a",default:.9,storage:"field"},{name:"albedo_b",glslType:"Spectrum",role:"reflectance",source:"albedo_b",default:.1,storage:"field"},{name:"uv_scale",glslType:"float",source:"uv_scale",default:8,storage:"field",constraint:{kind:"positive"}}],albedo:{fn:"checker_albedo"},capabilities:{nonDeltaLobes:!0,transmission:!1,support:"hemisphere",emissive:!1,readsUv:!0}},H={lambert:Rl,dielectric:Al,rough_dielectric:Pl,ggx:Il,mirror:Dl,checker:Nl};function Ra(e){return[...e.properties,...(e.derived??[]).map(t=>({name:t.name,...t.glslType==="Spectrum"?{glslType:t.glslType,role:t.role}:{glslType:t.glslType},source:t.name,default:0,storage:"field"}))]}function ka(e){const t=H[e];if(!t)throw new Error(`material model '${e}' has no descriptor (Validator should have rejected it)`);return t}function pt(e){return e!=="none"&&(H[e]?.capabilities.transmission??!1)}function Aa(e){if(e==="none")return!1;const t=H[e];return t===void 0?!0:t.capabilities.support==="sphere"&&t.capabilities.nonDeltaLobes}const Ne="emission";function Nn(e){return H[e]?.properties.find(t=>t.role==="index"&&t.storage==="region-table")}const $a=2,Ol=2,te=12,Ti=64,Fl=1.00000024;function Ri(e,t,n,i=!1){return["    vec3 inv = 1.0 / ray.direction;   // hoisted — the slab test takes it","    int stack[BVH_STACK_DEPTH]; int ptr = 0; stack[0] = 0;","    while (ptr >= 0) {","        int ni = stack[ptr]; ptr--;",`        vec4 n0 = texelFetch(u_data_nodes, data_texel1d(uint(${e} + ni * 2)), 0);`,`        vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${e} + ni * 2 + 1)), 0);`,...i?["        float lt0, lt1;",`        if (!bvh_aabb_hit_range(n0.xyz, n1.xyz, ray.origin, inv, ${t}, lt0, lt1)) continue;`]:[`        if (!bvh_aabb_hit(n0.xyz, n1.xyz, ray.origin, inv, ${t})) continue;`],"        if (n0.w >= 0.0) {","            int off = int(n1.w), cnt = int(n0.w);",...n.map(r=>"            "+r),"        } else {","            int axis = int(-n0.w - 1.0); int L = ni + 1; int R = int(n1.w);","            bool nf = ray.direction[axis] >= 0.0;","            if (ptr + 2 < BVH_STACK_DEPTH) { stack[++ptr] = nf ? R : L; stack[++ptr] = nf ? L : R; }","        }","    }"]}function Ia(){return{min:[1/0,1/0,1/0],max:[-1/0,-1/0,-1/0]}}function Bl(e,t){for(let n=0;n<3;n++)t[n]<e.min[n]&&(e.min[n]=t[n]),t[n]>e.max[n]&&(e.max[n]=t[n])}function La(e,t,n){const{leafSize:i,weights:r,alwaysSplit:a=!1,depthCap:s,fallback:o}=n,l=new Float32Array(t),u=new Float32Array(t),c=new Float32Array(t);for(let _=0;_<t;_++)l[_]=(e[6*_]+e[6*_+3])*.5,u[_]=(e[6*_+1]+e[6*_+4])*.5,c[_]=(e[6*_+2]+e[6*_+5])*.5;const d=_=>_===0?l:_===1?u:c,h=new Uint32Array(t);for(let _=0;_<t;_++)h[_]=_;let m=0;const p=new Float64Array(6),g=new Float64Array(6),x=new Float64Array(6),v=new Float64Array(3*te*6),b=new Int32Array(3*te),y=new Float64Array(3*te),w=new Float32Array(te-1),E=new Float32Array(te-1),$=new Int32Array(te-1),P=new Int32Array(te-1),q=new Float64Array(te-1),z=new Float64Array(te-1);let F=0;const V=(_,S)=>{_[S]=1/0,_[S+1]=1/0,_[S+2]=1/0,_[S+3]=-1/0,_[S+4]=-1/0,_[S+5]=-1/0},W=(_,S,R,T)=>{for(let I=0;I<3;I++)R[T+I]<_[S+I]&&(_[S+I]=R[T+I]),R[T+3+I]>_[S+3+I]&&(_[S+3+I]=R[T+3+I])},A=(_,S)=>{const R=_[S+3]-_[S],T=_[S+4]-_[S+1],I=_[S+5]-_[S+2];return R<0||T<0||I<0?0:2*(R*T+T*I+I*R)},C=_=>_<=1?0:32-Math.clz32(_-1),f=(_,S,R,T,I)=>{R>F&&(F=R);const N=m++;V(p,0),V(g,0);let D=0;for(let _e=_;_e<S;_e++){const ee=h[_e],Z=6*ee;e[Z]<p[0]&&(p[0]=e[Z]),e[Z+1]<p[1]&&(p[1]=e[Z+1]),e[Z+2]<p[2]&&(p[2]=e[Z+2]),e[Z+3]>p[3]&&(p[3]=e[Z+3]),e[Z+4]>p[4]&&(p[4]=e[Z+4]),e[Z+5]>p[5]&&(p[5]=e[Z+5]),l[ee]<g[0]&&(g[0]=l[ee]),l[ee]>g[3]&&(g[3]=l[ee]),u[ee]<g[1]&&(g[1]=u[ee]),u[ee]>g[4]&&(g[4]=u[ee]),c[ee]<g[2]&&(g[2]=c[ee]),c[ee]>g[5]&&(g[5]=c[ee]),r!==void 0&&(D+=r[ee])}const M=S-_,k=()=>(n.emitLeaf(N,_,M,p[0],p[1],p[2],p[3],p[4],p[5],D,T,I,h),N);if(M<=i)return k();const X=s!==void 0&&R+C(M)>=s;let K=-1,ve=-1,be=1/0;const Pe=g[3]-g[0]>=1e-12,Me=g[4]-g[1]>=1e-12,ye=g[5]-g[2]>=1e-12;if(!X&&(Pe||Me||ye)){const _e=Pe?te/(g[3]-g[0]):0,ee=Me?te/(g[4]-g[1]):0,Z=ye?te/(g[5]-g[2]):0,ue=g[0],ie=g[1],xe=g[2];for(let J=0;J<3*te;J++)V(v,6*J),b[J]=0,y[J]=0;for(let J=_;J<S;J++){const L=h[J],B=6*L,j=e[B],O=e[B+1],he=e[B+2],St=e[B+3],ar=e[B+4],sr=e[B+5];for(let Ut=0;Ut<3;Ut++){let tt;if(Ut===0){if(!Pe)continue;tt=Math.floor((l[L]-ue)*_e)}else if(Ut===1){if(!Me)continue;tt=Math.floor((u[L]-ie)*ee)}else{if(!ye)continue;tt=Math.floor((c[L]-xe)*Z)}tt<0&&(tt=0),tt>=te&&(tt=te-1);const si=Ut*te+tt;b[si]++,y[si]+=r!==void 0?r[L]:1;const Ae=6*si;j<v[Ae]&&(v[Ae]=j),O<v[Ae+1]&&(v[Ae+1]=O),he<v[Ae+2]&&(v[Ae+2]=he),St>v[Ae+3]&&(v[Ae+3]=St),ar>v[Ae+4]&&(v[Ae+4]=ar),sr>v[Ae+5]&&(v[Ae+5]=sr)}}for(let J=0;J<3;J++){if(J===0?!Pe:J===1?!Me:!ye)continue;const L=J*te;V(x,0);let B=0,j=0;for(let O=0;O<te-1;O++)W(x,0,v,6*(L+O)),B+=b[L+O],j+=y[L+O],w[O]=A(x,0),$[O]=B,q[O]=j;V(x,0),B=0,j=0;for(let O=te-1;O>0;O--)W(x,0,v,6*(L+O)),B+=b[L+O],j+=y[L+O],E[O-1]=A(x,0),P[O-1]=B,z[O-1]=j;for(let O=0;O<te-1;O++){if($[O]===0||P[O]===0)continue;const he=w[O]*q[O]+E[O]*z[O];he<be&&(be=he,K=J,ve=O)}}}if(!a){const _e=A(p,0)*(r!==void 0?D:M);if(K===-1||be>=_e)return k()}let Re=-1;if(K!==-1){const _e=g[K],ee=te/(g[3+K]-g[K]),Z=d(K);let ue=_;for(let ie=_;ie<S;ie++){const xe=h[ie];let J=Math.floor((Z[xe]-_e)*ee);if(J<0&&(J=0),J>=te&&(J=te-1),J<=ve){const L=h[ie];h[ie]=h[ue],h[ue]=L,ue++}}ue>_&&ue<S&&(Re=ue)}if(Re===-1){if(o==="sorted-median"){const _e=g[3]-g[0],ee=g[4]-g[1],Z=g[5]-g[2],ue=_e>=ee&&_e>=Z?0:ee>=Z?1:2,ie=d(ue),xe=Array.from(h.subarray(_,S));xe.sort((J,L)=>ie[J]-ie[L]),h.set(xe,_)}Re=_+S>>1}const ct=p[0],et=p[1],de=p[2],De=p[3],He=p[4],dt=p[5],ke=R<24?T|1<<R:T,dn=R<24?I:I|1<<R-24;f(_,Re,R+1,T,I);const un=f(Re,S,R+1,ke,dn);return n.emitInternal(N,K,un,ct,et,de,De,He,dt,D),N};return t>0&&f(0,t,0,0,0),{order:h,nodeCount:m,maxDepth:F}}function ei(e,t,n=$a,i=!1){const r=new Float32Array(t>0?8*(2*t-1):0),{order:a,nodeCount:s,maxDepth:o}=La(e,t,{leafSize:n,alwaysSplit:i,fallback:"median",emitLeaf:(l,u,c,d,h,m,p,g,x)=>{r[l*8+0]=d,r[l*8+1]=h,r[l*8+2]=m,r[l*8+3]=c,r[l*8+4]=p,r[l*8+5]=g,r[l*8+6]=x,r[l*8+7]=u},emitInternal:(l,u,c,d,h,m,p,g,x)=>{r[l*8+0]=d,r[l*8+1]=h,r[l*8+2]=m,r[l*8+3]=-1-Math.max(u,0),r[l*8+4]=p,r[l*8+5]=g,r[l*8+6]=x,r[l*8+7]=c}});return o>=Ti&&console.warn(`BVH depth ${o} >= BVH_STACK_DEPTH ${Ti} for ${t} items — the GLSL walk may drop deep subtrees; raise BVH_STACK_DEPTH or check for degenerate geometry.`),{nodes:r.subarray(0,s*8),nodeCount:s,order:a,maxDepth:o}}function Wi(e){return e>0?2*e-1:0}function Pa(e,t){return["    int stack[BVH_STACK_DEPTH]; int ptr = 0; stack[0] = 0;","    while (ptr >= 0) {","        int ni = stack[ptr]; ptr--;",`        vec4 n0 = texelFetch(u_data_nodes, data_texel1d(uint(${e} + ni * 2)), 0);`,`        vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${e} + ni * 2 + 1)), 0);`,"        if (!bvh_aabb_contains(n0.xyz, n1.xyz, p)) continue;","        if (n0.w >= 0.0) {","            int off = int(n1.w), cnt = int(n0.w);",...t.map(n=>"            "+n),"        } else {","            int L = ni + 1, R = int(n1.w);","            if (ptr + 2 < BVH_STACK_DEPTH) { stack[++ptr] = L; stack[++ptr] = R; }","        }","    }"]}function ql(e,t=$a){const n=e.length,i=new Float64Array(6*n);for(let r=0;r<n;r++)i[6*r]=e[r].min[0],i[6*r+1]=e[r].min[1],i[6*r+2]=e[r].min[2],i[6*r+3]=e[r].max[0],i[6*r+4]=e[r].max[1],i[6*r+5]=e[r].max[2];return ei(i,n,t)}function zl(e,t){const n=t.length/3,i=new Float64Array(6*n);for(let u=0;u<n;u++){let c=1/0,d=1/0,h=1/0,m=-1/0,p=-1/0,g=-1/0;for(let x=0;x<3;x++){const v=t[u*3+x]*3,b=e[v],y=e[v+1],w=e[v+2];b<c&&(c=b),b>m&&(m=b),y<d&&(d=y),y>p&&(p=y),w<h&&(h=w),w>g&&(g=w)}i[6*u]=c,i[6*u+1]=d,i[6*u+2]=h,i[6*u+3]=m,i[6*u+4]=p,i[6*u+5]=g}const{nodes:r,nodeCount:a,order:s,maxDepth:o}=ei(i,n),l=new Uint32Array(n*3);for(let u=0;u<n;u++){const c=s[u];l[u*3+0]=t[c*3+0],l[u*3+1]=t[c*3+1],l[u*3+2]=t[c*3+2]}return{nodes:r,nodeCount:a,reindexedTriangles:l,maxDepth:o,rootBox:Ma(r,a)}}function Ma(e,t){return t===0?Ia():{min:[e[0],e[1],e[2]],max:[e[4],e[5],e[6]]}}function Da(e,t){const n=Ia();for(let i=0;i<8;i++)Bl(n,t([i&1?e.max[0]:e.min[0],i&2?e.max[1]:e.min[1],i&4?e.max[2]:e.min[2]]));return n}function Vi(e){return e.filter(t=>"kind"in t&&t.kind==="mesh")}function jl(e){const t=zl(e.positions,e.indices);return{vertexCount:e.positions.length/3,triCount:t.reindexedTriangles.length/3,reindexedTriangles:t.reindexedTriangles,nodes:t.nodes,nodeCount:t.nodeCount,rootBox:t.rootBox}}const ki=20,Ca=5,gr=3,Gl=24,Ul=1,Hl=.3,Ai=24;function Na(e){return Ca*Wi(e)}const Oa=new ArrayBuffer(4),Fa=new Float32Array(Oa),Ba=new Uint32Array(Oa),pn=e=>(Fa[0]=e,Ba[0]),Ht=e=>(Ba[0]=e,Fa[0]);function Wl(e,t,n=Hl){if(t===0)return{nodes:new Uint32Array(0),nodeCount:0,order:new Uint32Array(0),maxDepth:0};const i=ei(e,t,1,!0),r=i.nodes,a=i.nodeCount,s=A=>r[8*A+3]>=0,o=A=>r[8*A+7],l=new Uint32Array(a),u=new Uint32Array(a),c=new Float32Array(a),d=new Float64Array(6*a);for(let A=a-1;A>=0;A--){const C=r[8*A+4]-r[8*A],f=r[8*A+5]-r[8*A+1],_=r[8*A+6]-r[8*A+2];if(c[A]=Math.max(0,2*(C*f+f*_+_*C)),s(A)){l[A]=r[8*A+7],u[A]=l[A]+r[8*A+3];for(let S=0;S<3;S++)d[6*A+S]=1/0,d[6*A+3+S]=-1/0;for(let S=l[A];S<u[A];S++){const R=i.order[S];for(let T=0;T<3;T++)d[6*A+T]=Math.min(d[6*A+T],e[6*R+T]),d[6*A+3+T]=Math.max(d[6*A+3+T],e[6*R+3+T])}}else{l[A]=l[A+1],u[A]=u[o(A)];const S=A+1,R=o(A);for(let T=0;T<3;T++)d[6*A+T]=Math.min(d[6*S+T],d[6*R+T]),d[6*A+3+T]=Math.max(d[6*S+3+T],d[6*R+3+T])}}const h=A=>u[A]-l[A],m=new Float32Array(7*a),p=new Uint8Array(7*a),g=1/0,x=(A,C,f)=>{let _=g;for(let S=Math.max(1,f-7);S<f&&S<=7;S++){const R=m[7*A+S-1]+m[7*C+(f-S)-1];R<_&&(_=R)}return _};for(let A=a-1;A>=0;A--){const C=c[A];if(s(A)){for(let I=0;I<7;I++)m[7*A+I]=C*n,p[7*A+I]=0;continue}const f=A+1,_=o(A),S=h(A),R=S<=gr?C*S*n:g,T=x(f,_,8)+C*Ul;R<=T?(m[7*A]=R,p[7*A]=0):(m[7*A]=T,p[7*A]=1);for(let I=2;I<=7;I++){const N=m[7*A+I-2],D=x(f,_,I);D<N?(m[7*A+I-1]=D,p[7*A+I-1]=3):(m[7*A+I-1]=N,p[7*A+I-1]=2)}}const v=(A,C,f)=>{if(C===1||s(A)){f.push(A);return}if(p[7*A+C-1]===2){v(A,C-1,f);return}const S=A+1,R=o(A);let T=-1,I=g;for(let N=Math.max(1,C-7);N<C&&N<=7;N++){const D=m[7*S+N-1]+m[7*R+(C-N)-1];D<I&&(I=D,T=N)}v(S,T,f),v(R,C-T,f)},b=A=>{const C=[];if(s(A))return C.push(A),C;const f=A+1,_=o(A);let S=-1,R=g;for(let T=1;T<=7;T++){const I=m[7*f+T-1]+m[7*_+(8-T)-1];I<R&&(R=I,S=T)}return v(f,S,C),v(_,8-S,C),C},y=A=>p[7*A]===0;let w=0;const E=A=>{w++;for(const C of b(A))y(C)||E(C)};E(0);const $=new Uint32Array(w*ki),P=new Uint32Array(t);let q=0,z=0,F=0;const V=(A,C,f,_)=>{const S=(r[8*A]+r[8*A+4])*.5,R=(r[8*A+1]+r[8*A+5])*.5,T=(r[8*A+2]+r[8*A+6])*.5;return(S-C>0?1:0)|(R-f>0?2:0)|(T-_>0?4:0)},W=(A,C,f)=>{f>F&&(F=f);const _=b(A);let S=1/0,R=1/0,T=1/0,I=-1/0,N=-1/0,D=-1/0;for(const L of _)S=Math.min(S,d[6*L]),R=Math.min(R,d[6*L+1]),T=Math.min(T,d[6*L+2]),I=Math.max(I,d[6*L+3]),N=Math.max(N,d[6*L+4]),D=Math.max(D,d[6*L+5]);const M=(S+I)*.5,k=(R+N)*.5,X=(T+D)*.5,K=L=>{if(L===0)return-Math.pow(2,-149);const B=pn(L);return Ht(L>0?B-1:B+1)},ve=L=>{const B=Math.fround(L);return B>L?K(B):B},be=new Int32Array(8).fill(-1);for(let L=0;L<_.length;L++){let j=V(_[L],M,k,X);for(;be[j]>=0;)j=j+1&7;be[j]=L}const Pe=ve(S),Me=ve(R),ye=ve(T),Re=(L,B)=>{const j=B-L;let O;for(j>0?O=Math.max(1,Math.ceil(Math.log2(j/255))+127):O=1;O<255&&Math.fround(L+255*Ht(O<<23))<B;)O++;if(O>254)throw new Error(`cwbvh: extent ${j} exceeds the exponent range`);return O},ct=Re(Pe,I),et=Re(Me,N),de=Re(ye,D),De=Ht(ct<<23),He=Ht(et<<23),dt=Ht(de<<23),ke=C*ki;$[ke]=pn(Pe),$[ke+1]=pn(Me),$[ke+2]=pn(ye);let dn=0,un=0;for(let L=0;L<8;L++)be[L]>=0&&!y(_[be[L]])&&un++;const _e=q;q+=un;const ee=z,Z=new Uint8Array(24),ue=new Uint8Array(24),ie=new Uint8Array(8),xe=(L,B,j,O)=>{let he=O?Math.ceil((L-B)/j):Math.floor((L-B)/j);for(he=Math.max(0,Math.min(255,he));O?Math.fround(B+he*j)<L&&he<255:Math.fround(B+he*j)>L&&he>0;)he+=O?1:-1;return he};for(let L=0;L<8;L++)Z[L]=255,Z[8+L]=255,Z[16+L]=255,ue[L]=0,ue[8+L]=0,ue[16+L]=0;for(let L=0;L<8;L++){const B=be[L];if(B<0)continue;const j=_[B];if(Z[L]=xe(d[6*j],Pe,De,!1),Z[8+L]=xe(d[6*j+1],Me,He,!1),Z[16+L]=xe(d[6*j+2],ye,dt,!1),ue[L]=xe(d[6*j+3],Pe,De,!0),ue[8+L]=xe(d[6*j+4],Me,He,!0),ue[16+L]=xe(d[6*j+5],ye,dt,!0),y(j)){const O=h(j);if(O>gr)throw new Error("cwbvh: leaf child over P_max (DP invariant broken)");const he=z-ee;if(he+O>Gl)throw new Error("cwbvh: node item run over 24 (DP invariant broken)");ie[L]=(1<<O)-1<<5|he;for(let St=l[j];St<u[j];St++)P[z++]=i.order[St]}else dn|=1<<L,ie[L]=32|24+L}$[ke+3]=ct|et<<8|de<<16|dn<<24,$[ke+4]=_e,$[ke+5]=ee,$[ke+6]=ie[0]|ie[1]<<8|ie[2]<<16|ie[3]<<24,$[ke+7]=ie[4]|ie[5]<<8|ie[6]<<16|ie[7]<<24;for(let L=0;L<6;L++){const B=L<3?Z:ue,j=L%3*8;$[ke+8+2*L]=B[j]|B[j+1]<<8|B[j+2]<<16|B[j+3]<<24,$[ke+9+2*L]=B[j+4]|B[j+5]<<8|B[j+6]<<16|B[j+7]<<24}let J=0;for(let L=0;L<8;L++){const B=be[L];B>=0&&!y(_[B])&&W(_[B],_e+J++,f+1)}};if(q=1,W(0,0,1),q!==w)throw new Error(`cwbvh: emitted ${q} nodes, counted ${w}`);if(z!==t)throw new Error(`cwbvh: emitted ${z} items of ${t}`);return F>=Ai&&console.warn(`CWBVH depth ${F} >= CWBVH_STACK_DEPTH ${Ai} for ${t} items — the GLSL walk may drop deep subtrees; raise CWBVH_STACK_DEPTH or check for degenerate input.`),{nodes:$,nodeCount:w,order:P,maxDepth:F}}function ti(e){return e.filter(t=>"kind"in t&&t.kind==="instanced")}function bt(e){return Array.isArray(e)?e.length:e.count}function Xi(e,t,n){if(Array.isArray(e)){const i=e[t];n.qx=i.rotation[0],n.qy=i.rotation[1],n.qz=i.rotation[2],n.qw=i.rotation[3],n.s=i.scale,n.tx=i.translation[0],n.ty=i.translation[1],n.tz=i.translation[2];return}if(e.orientations!==void 0){const i=e.orientations,r=Math.hypot(i[4*t],i[4*t+1],i[4*t+2],i[4*t+3]);n.qx=i[4*t]/r,n.qy=i[4*t+1]/r,n.qz=i[4*t+2]/r,n.qw=i[4*t+3]/r}else n.qx=0,n.qy=0,n.qz=0,n.qw=1;n.s=e.sizes!==void 0?e.sizes[t]:1,n.tx=e.positions[3*t],n.ty=e.positions[3*t+1],n.tz=e.positions[3*t+2]}function qa(e,t){return(H[e]?.properties??[]).filter(i=>i.storage==="field"&&i.source in t).map(i=>({source:i.source,shape:i.glslType==="Spectrum"?"vec3":"float"}))}function za(e,t,n){return e*n+t}function Vl(e,t,n,i){return`texelFetch(u_data_records, data_texel1d(uint(${i} + ${e} * ${n} + ${t})), 0)`}function vr(e,t,n,i,r=!1){const a=Array.isArray(t)?t.length:t.count,s={qx:0,qy:0,qz:0,qw:1,s:1,tx:0,ty:0,tz:0},o=new Float64Array(6*a);for(let p=0;p<a;p++){Xi(t,p,s);let g=1/0,x=1/0,v=1/0,b=-1/0,y=-1/0,w=-1/0;for(let E=0;E<8;E++){const $=E&1?e.max[0]:e.min[0],P=E&2?e.max[1]:e.min[1],q=E&4?e.max[2]:e.min[2],z=2*(s.qy*q-s.qz*P),F=2*(s.qz*$-s.qx*q),V=2*(s.qx*P-s.qy*$),W=($+s.qw*z+s.qy*V-s.qz*F)*s.s+s.tx,A=(P+s.qw*F+s.qz*z-s.qx*V)*s.s+s.ty,C=(q+s.qw*V+s.qx*F-s.qy*z)*s.s+s.tz;W<g&&(g=W),W>b&&(b=W),A<x&&(x=A),A>y&&(y=A),C<v&&(v=C),C>w&&(w=C)}o[6*p]=g,o[6*p+1]=x,o[6*p+2]=v,o[6*p+3]=b,o[6*p+4]=y,o[6*p+5]=w}const{nodes:l,nodeCount:u,order:c}=ei(o,a,Ol),d=i!==void 0?_r(i,t,c,a,s):Xl(t,c,a,s);let h;if(n!==void 0&&n.length>0){const p=n.length;h=new Float32Array(a*p*4);for(let g=0;g<a;g++)for(let x=0;x<p;x++){const{values:v,shape:b}=n[x],y=c[g],w=za(g,x,p)*4;if(v instanceof Float32Array){b==="vec3"?(h[w+0]=v[3*y],h[w+1]=v[3*y+1],h[w+2]=v[3*y+2]):h[w+0]=v[y];continue}const E=v[y];typeof E=="number"?(h[w+0]=E,h[w+1]=b==="vec3"?E:0,h[w+2]=b==="vec3"?E:0):(h[w+0]=E[0],h[w+1]=E[1],h[w+2]=E[2])}}let m;if(r){if(i===void 0)throw new Error("packInstanceBatch: a CWBVH needs the params-tier record spec");const p=Wl(o,a);m={nodes:p.nodes,nodeCount:p.nodeCount,records:_r(i,t,p.order,a,s)}}return{placements:d,nodes:l,nodeCount:u,...h!==void 0?{attributes:h}:{},...m!==void 0?{cwbvh:m}:{}}}function Xl(e,t,n,i){const r=new Float32Array(n*8);for(let a=0;a<n;a++){Xi(e,t[a],i);const s=-i.qx,o=-i.qy,l=-i.qz,u=i.qw,c=2*(o*i.tz-l*i.ty),d=2*(l*i.tx-s*i.tz),h=2*(s*i.ty-o*i.tx);r[a*8+0]=s,r[a*8+1]=o,r[a*8+2]=l,r[a*8+3]=u,r[a*8+4]=-(i.tx+u*c+o*h-l*d),r[a*8+5]=-(i.ty+u*d+l*c-s*h),r[a*8+6]=-(i.tz+u*h+s*d-o*c),r[a*8+7]=i.s}return r}function _r(e,t,n,i,r){const a=Q(e.type),s=Ye(a,e.parameters),o=a.params.map(u=>{const c=s[u.name];return Array.isArray(c)?{point:u.kind==="point",width:3,v0:c[0],v1:c[1],v2:c[2]}:{point:u.kind==="point",width:1,v0:c,v1:0,v2:0}}),l=new Float32Array(i*4);for(let u=0;u<i;u++){Xi(t,n[u],r);let c=u*4;for(const d of o)if(d.point){const h=2*(r.qy*d.v2-r.qz*d.v1),m=2*(r.qz*d.v0-r.qx*d.v2),p=2*(r.qx*d.v1-r.qy*d.v0);l[c++]=(d.v0+r.qw*h+r.qy*p-r.qz*m)*r.s+r.tx,l[c++]=(d.v1+r.qw*m+r.qz*h-r.qx*p)*r.s+r.ty,l[c++]=(d.v2+r.qw*p+r.qx*m-r.qy*h)*r.s+r.tz}else d.width===3?(l[c++]=d.v0*r.s,l[c++]=d.v1*r.s,l[c++]=d.v2*r.s):l[c++]=d.v0*r.s}return l}const ja="bvh",On={brute:{nodeTexture:!1,nearestCall:(e,t)=>`mesh_nearest_local(u_data_vertices, u_data_indices, u_data_normals, u_data_uvs, ${e.vbase}u, ${e.tbase}u, ${t.triCount}u, ${t.smooth}, ${t.ro}, ${t.rd}, hit.t, nLocal, gLocal, uv)`,anyCall:(e,t)=>`mesh_any_local(u_data_vertices, u_data_indices, ${e.vbase}u, ${e.tbase}u, ${t.triCount}u, ${t.ro}, ${t.rd}, maxDist)`},bvh:{nodeTexture:!0,nearestCall:(e,t)=>`mesh_nearest_bvh(u_data_vertices, u_data_indices, u_data_normals, u_data_uvs, u_data_nodes, ${e.vbase}u, ${e.tbase}u, ${e.nbase}u, ${t.smooth}, ${t.ro}, ${t.rd}, hit.t, nLocal, gLocal, uv)`,anyCall:(e,t)=>`mesh_any_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${e.vbase}u, ${e.tbase}u, ${e.nbase}u, ${t.ro}, ${t.rd}, maxDist)`}},Ga="tlas",Fn={linear:{tlasTexture:!1,walk:(e,t,n,i)=>[`    for (int i = 0; i < ${t}; i++) {`,...i.map(r=>"        "+r),"    }"]},tlas:{tlasTexture:!0,walk:(e,t,n,i)=>Ri(e.tlasBase,n,["for (int j = 0; j < cnt; j++) {","    int i = off + j;",...i.map(r=>"    "+r),"}"])},cwbvh:{tlasTexture:!1,nodesqTexture:!0,walk:(e,t,n,i)=>["    vec3 rdc = ray.direction;   // NaN guard: q·(1/0) with q=0 is NaN and silently kills pruning","    rdc.x = abs(rdc.x) < 1e-20 ? (rdc.x < 0.0 ? -1e-20 : 1e-20) : rdc.x;","    rdc.y = abs(rdc.y) < 1e-20 ? (rdc.y < 0.0 ? -1e-20 : 1e-20) : rdc.y;","    rdc.z = abs(rdc.z) < 1e-20 ? (rdc.z < 0.0 ? -1e-20 : 1e-20) : rdc.z;","    uint octinv = 7u - ((rdc.x < 0.0 ? 1u : 0u) | (rdc.y < 0.0 ? 2u : 0u) | (rdc.z < 0.0 ? 4u : 0u));","    vec3 inv = 1.0 / rdc;","    uvec2 stack[CWBVH_STACK_DEPTH]; int ptr = -1;","    // Root as a single-child pseudo-group at slot 0 (imask bit 0 → popc addressing yields 0).","    uint gBase = 0u; uint gHits = 1u << (octinv & 7u); uint gImask = 1u;","    for (int guard = 0; guard < 65536; guard++) {","        if (gHits == 0u) { if (ptr < 0) break; gBase = stack[ptr].x; gHits = stack[ptr].y & 0xFFu; gImask = stack[ptr].y >> 8; ptr--; continue; }","        int bit = cwbvh_findMSB24(gHits);","        gHits &= ~(1u << uint(bit));","        uint slot = (uint(bit) ^ octinv) & 7u;","        uint child = gBase + cwbvh_popc8(gImask & ((1u << slot) - 1u));","        if (gHits != 0u && ptr + 1 < CWBVH_STACK_DEPTH) { ptr++; stack[ptr] = uvec2(gBase, gHits | (gImask << 8)); }",`        uvec4 n0 = texelFetch(u_data_nodesq, data_texel1d(${e.cwbvhNodesBase}u + child * 5u), 0);`,`        uvec4 n1 = texelFetch(u_data_nodesq, data_texel1d(${e.cwbvhNodesBase}u + child * 5u + 1u), 0);`,`        uvec4 n2 = texelFetch(u_data_nodesq, data_texel1d(${e.cwbvhNodesBase}u + child * 5u + 2u), 0);`,`        uvec4 n3 = texelFetch(u_data_nodesq, data_texel1d(${e.cwbvhNodesBase}u + child * 5u + 3u), 0);`,`        uvec4 n4 = texelFetch(u_data_nodesq, data_texel1d(${e.cwbvhNodesBase}u + child * 5u + 4u), 0);`,"        vec3 p = vec3(uintBitsToFloat(n0.x), uintBitsToFloat(n0.y), uintBitsToFloat(n0.z));","        // dq = 2^e / d (the exponent bytes shifted into fp32 position — exact power-of-two scale).","        vec3 dq = vec3(uintBitsToFloat((n0.w & 0xFFu) << 23), uintBitsToFloat(((n0.w >> 8) & 0xFFu) << 23), uintBitsToFloat(((n0.w >> 16) & 0xFFu) << 23)) * inv;","        uint imask = (n0.w >> 24) & 0xFFu;","        vec3 oq = (p - ray.origin) * inv;","        uint hits = 0u; uint leafBits = 0u;","        for (uint sl = 0u; sl < 8u; sl++) {","            uint m = ((sl < 4u ? n1.z : n1.w) >> (8u * (sl & 3u))) & 0xFFu;","            if (m == 0u) continue;","            uint sh = 8u * (sl & 3u);","            float qlx = float(((sl < 4u ? n2.x : n2.y) >> sh) & 0xFFu);","            float qly = float(((sl < 4u ? n2.z : n2.w) >> sh) & 0xFFu);","            float qlz = float(((sl < 4u ? n3.x : n3.y) >> sh) & 0xFFu);","            float qhx = float(((sl < 4u ? n3.z : n3.w) >> sh) & 0xFFu);","            float qhy = float(((sl < 4u ? n4.x : n4.y) >> sh) & 0xFFu);","            float qhz = float(((sl < 4u ? n4.z : n4.w) >> sh) & 0xFFu);","            float lox = qlx * dq.x + oq.x; float hix = qhx * dq.x + oq.x;","            float loy = qly * dq.y + oq.y; float hiy = qhy * dq.y + oq.y;","            float loz = qlz * dq.z + oq.z; float hiz = qhz * dq.z + oq.z;","            float tn = max(max(min(lox, hix), min(loy, hiy)), max(min(loz, hiz), 0.0));",`            float tf = min(min(max(lox, hix), max(loy, hiy)), min(max(loz, hiz), ${n})) * BVH_TFAR_PAD;`,"            if (tf < tn) continue;","            if ((m & 0xE0u) == 0x20u && (m & 0x1Fu) >= 24u) hits |= 1u << ((((m & 0x1Fu) - 24u) ^ octinv) & 7u);","            else leafBits |= (m >> 5) << (m & 0x1Fu);","        }","        while (leafBits != 0u) {","            int lb = cwbvh_findMSB24(leafBits);","            leafBits &= ~(1u << uint(lb));","            int i = int(n1.y) + lb;",...i.map(r=>"            "+r),"        }","        if (hits != 0u) { gBase = n1.x; gHits = hits; gImask = imask; } else { gHits = 0u; }","    }"]}},Ua="unrolled",Ha=9,br={unrolled:{},table:{}},Ze=5,Zt=0,Bn=1,Kl=2,Jt=3;function Yl(e){return{cwbvh:e.intersection.classes.instanced&&e.intersection.instanceAccel==="cwbvh",lightTree:e.estimator.lighting?.selection==="bvh",sceneTable:e.intersection.objectDispatch==="table"}}function Ql(e){return{cwbvh:e.some(t=>t.cwbvh),lightTree:e.some(t=>t.lightTree),sceneTable:e.some(t=>t.sceneTable)}}function Ki(e,t){const n=t.materials[e];return n===void 0?!1:(H[n.model??""]?.capabilities.readsUv??!1)||Object.values(n).some(re)}function en(e,t){return se[e.type]?.uvChart!==!0?!1:Ki(e.material,t)&&!Ue(Qt(e.transform).rotation)}function tn(e,t){return pe(e.prototype)||e.placementRecord==="frame"||ze(e.prototype.type,e.prototype.backend)==="sdf"||nl(e.prototype.type)===null||Ki(e.prototype.material,t)?"frame":"params"}function Wa(e,t){const n=e.materials[t.material];return n!==void 0&&n.sampleAsLight!==!1&&nt(n.emission)&&Yi(t,e)}function nn(e){return Object.values(Y).find(t=>t.region?.primitive===e&&t.valuesFromRegion!==void 0)?.kind}function Yi(e,t){return pe(e)?!Te(e.transform):Ct(e)?nn(e.type)!==void 0&&ze(e.type,e.backend)==="analytic"&&!Te(e.transform)&&!en(e,t):!1}function qn(e){const t=[];return e.objects.forEach((n,i)=>{if(!Ct(n))return;const r=e.materials[n.material];r===void 0||r.sampleAsLight===!1||nt(r.emission)&&Yi(n,e)&&t.push({index:i,kind:nn(n.type)})}),e.objects.forEach((n,i)=>{pe(n)&&Wa(e,n)&&t.push({index:i,kind:"mesh"})}),t}function yr(e){return Lt(e,[0,0,0])}function Va(e){const t=[];e.lights.forEach((n,i)=>{Y[n.kind]!==void 0&&t.push({kind:n.kind,source:{authored:i}})});for(const{index:n,kind:i}of qn(e))t.push({kind:i,source:{object:n}});return t}function Zl(e){return e.every(t=>Y[t.kind]?.treeBounds!==void 0)}function Tn(e,t){if(pe(e.prototype)||e.prototype.type!=="sphere"||tn(e,t)!=="params")return!1;const n=t.materials[e.prototype.material];return n===void 0||n.sampleAsLight===!1?!1:e.attributes!==void 0&&Ne in e.attributes&&(H[n.model??""]?.properties??[]).some(i=>i.source===Ne&&i.storage==="field")?!0:nt(n.emission)}function zn(e){return ti(e.objects).map((t,n)=>({ordinal:n,count:bt(t.placements),eligible:Tn(t,e)})).filter(t=>t.eligible).map(({ordinal:t,count:n})=>({ordinal:t,count:n}))}function $i(e,t){return(e.estimator.lightSelection??Cn)==="bvh"&&t.some(n=>n.count>0)&&e.estimator.directLighting!=="none"}function jn(e,t){const n=t.materials[e.prototype.material];return n===void 0||!(H[n.model??""]?.capabilities.transmission===!0||n.medium!==void 0)?!1:pe(e.prototype)?e.prototype.closed===!0:se[e.prototype.type]?.thin!==!0}function Jl(e){return e.objects.length+e.lights.filter(t=>Y[t.kind]?.region!==void 0).length}function ec(e,t){const n=Vi(e.objects),i=ti(e.objects),r=n.map(E=>({vertexCount:E.positions.length/3,triCount:E.indices.length/3})),a=[];for(const E of i)pe(E.prototype)?(a.push(r.length),r.push({vertexCount:E.prototype.positions.length/3,triCount:E.prototype.indices.length/3})):a.push(null);const s=i.map(E=>tn(E,e)),o=i.map((E,$)=>{const P=bt(E.placements),q=qa(e.materials[E.prototype.material]?.model??"",E.attributes??{}).length*P,z=t.cwbvh&&s[$]==="params"&&q===0;return{instanceCount:P,placementTexels:s[$]==="params"?1:2,attrTexels:q,cwbvhNodeTexels:z?Na(P):0,cwbvhRecordTexels:z?P:0}}),l=n.map((E,$)=>({m:E,i:$})).filter(({m:E})=>Wa(e,E)).map(({m:E,i:$})=>({meshOrdinal:$,vertexCount:E.positions.length/3,triCount:E.indices.length/3})),u=[];e.objects.forEach((E,$)=>{if(!Ct(E)||Te(E.transform)||en(E,e)||ze(E.type,E.backend)!=="analytic")return;const P=se[E.type];Ei(E.type)&&(P.similarityClosed!==!0&&!Ue(Qt(E.transform).rotation)||u.push({sceneIndex:$,type:E.type,solid:P.thin!==!0}))});const c=[...u.filter(E=>E.solid),...u.filter(E=>!E.solid)],d=new Map;for(const E of Object.keys(se))c.some($=>$.type===E)&&d.set(E,d.size);const h=[];e.objects.forEach((E,$)=>{if(!Ct(E)||Te(E.transform)||en(E,e)||ze(E.type,E.backend)!=="sdf")return;const P=se[E.type];if(!Ei(E.type))return;const q=[...P.params,...P.derivedFields??[]].reduce((z,F)=>z+(F.shape==="vec3"?3:1),0);1+Math.ceil(q/4)+2>Ze||Hi(E.type,E.parameters,Qt(E.transform)).residual.scale===1&&h.push({sceneIndex:$,type:E.type,solid:P.thin!==!0})});const m=[...h.filter(E=>E.solid),...h.filter(E=>!E.solid)],p=new Map;for(const E of Object.keys(se))m.some($=>$.type===E)&&p.set(E,d.size+p.size);const g=[...c.map((E,$)=>({kind:Zt,ref:$})),...n.map((E,$)=>({m:E,i:$})).filter(({m:E})=>!Te(E.transform)).map(({i:E})=>({kind:Bn,ref:E})),...i.map((E,$)=>({kind:Kl,ref:$})),...m.map((E,$)=>({kind:Jt,ref:$}))],x=t.sceneTable&&g.length>0?{leaves:g,analytic:c,solidCount:c.filter(E=>E.solid).length,kindCodes:d,sdf:m,sdfKindCodes:p}:null,v=Va(e),b=zn(e),y=v.length+b.reduce((E,$)=>E+$.count,0),w=t.lightTree&&y>0&&Zl(v)?{count:y,tableTexels:v.length*(v.length>0?Jn(v.map(E=>E.kind)).strideTexels:0)}:null;return{tenants:{meshes:r,batches:o,meshLights:l,sceneTable:x!==null?{leafCount:x.leaves.length,analyticTexels:(x.analytic.length+x.sdf.length)*Ze}:null,lightTree:w,regionMaterials:x!==null?{count:Jl(e)}:null},batchGeometrySlot:a,batchPlacementRecord:s,table:x,lightBatches:b}}function tc(e){let t=e.ambientMedium!==void 0,n=!1,i=!1,r=!1;for(const l of Object.values(e.materials))l.model==="none"&&(r=!0),l.medium!==void 0&&(t=!0,ht(l.medium)&&(n=!0),Ke(l.medium)&&(i=!0));const a=e.lights.length+qn(e).length,s=e.environment;let o=!1;if(s?.type==="image"||s?.type==="procedural")o=s.sampleAsLight!==!1;else if(s?.type==="constant"){const l=s.color,u=Bt(l);o=s.sampleAsLight===!0&&(s.intensity??1)>0&&u}return{ambientSpace:e.ambientSpace.type,geometry:{hasMeshes:e.objects.some(l=>"kind"in l)},lighting:{totalLightCount:a},media:{hasMedia:t,hasScatteringMedia:n,hasEmissiveMedia:i,hasNullInterfaces:r},environment:{samplable:o}}}function nc(e){const t=[],n=(i,r)=>{const a=o=>typeof o=="number"?[o]:Array.isArray(o)?o.filter(l=>typeof l=="number"):[];return(U(i)?[i.default,i.min,i.max]:[i]).every(o=>a(o).every(l=>l<=r))};for(const[i,r]of e.objects.entries()){if(!Ee(r))continue;const a=e.materials[r.prototype.material];for(const s of H[a?.model]?.properties??[]){const o=r.attributes?.[s.source];o===void 0||s.role!=="reflectance"||Array.from(o).every(l=>n(l,1))||t.push(`spectral object ${i} attribute '${s.source}' requires RGB in [0,1]`)}}for(const[i,r]of Object.entries(e.materials)){const a=r.medium;if(a!==void 0){const s=Ie(a),o=!s&&qt(a);o&&!(typeof a.majorant=="number"&&Number.isFinite(a.majorant)&&a.majorant>=oi[0]&&a.majorant<=oi[1])&&t.push(`spectral medium '${i}' requires a density ceiling in [2^-60, 2^18]`);const l=!s&&!o&&Ke(a)&&ht(a),u=o?2**60:l?oi[1]/2:1/0;for(const c of["sigma_a","sigma_s"])Number.isFinite(u)&&!re(a[c])&&!n(a[c]??0,u)&&t.push(`spectral medium '${i}' property '${c}' must be at most ${u}, including parameter defaults and bounds`)}for(const s of H[r.model]?.properties??[]){if(s.role!=="reflectance")continue;const o=r[s.source]??s.default;re(o)||ge(o)||n(o,1)||t.push(`spectral material '${i}' property '${s.source}' requires RGB in [0,1], including parameter defaults and bounds`)}}return t}const ic=`// phase_hg.glsl — Henyey–Greenstein phase function (§3.5). Fields read: mp.phase_g.
// TRANSCRIBED from fable-reference-implementations §3 — the FORWARD convention:
// c is measured from the propagation direction (-wo), so the denominator is 1 + g² − 2gc
// (forward peak at c = 1 for g > 0). PBRT uses the OPPOSITE form (+2gc with dot(wo, wi));
// its own book footnotes the divergence from the scattering literature — do NOT "fix" this
// file against PBRT: mixing the conventions swaps forward/backward scattering AND desyncs
// eval from sample (the second-pass audit caught exactly this).
// Raw dot() is forced here: the pinned §3.5 signature carries no Point, so the metric seam
// (ambient_dot) waits for the phase interface to gain a position argument with curved spaces.

Spectrum hg_eval(Direction wi, Direction wo, MediumProperties mp) {
    float g = mp.phase_g;
    float c = dot(wi, -wo);                           // cos from the FORWARD (propagation) direction
    float d = 1.0 + g * g - 2.0 * g * c;
    return Spectrum((1.0 - g * g) / (4.0 * PI * d * sqrt(max(d, 1e-8))));
}

InteractionSample hg_sample(Direction wo, MediumProperties mp, vec2 xi) {
    float g = mp.phase_g;
    float cos_theta;
    if (abs(g) < 1e-3) {
        cos_theta = 1.0 - 2.0 * xi.x;                 // isotropic limit (the exact-inverse blows up at g→0)
    } else {
        float sq = (1.0 - g * g) / (1.0 - g + 2.0 * g * xi.x);
        cos_theta = (1.0 + g * g - sq * sq) / (2.0 * g);
    }
    float sin_theta = sqrt(max(0.0, 1.0 - cos_theta * cos_theta));
    float phi = TWO_PI * xi.y;
    vec3 t, b;
    build_basis(-wo, t, b);                           // frame around the propagation direction

    InteractionSample s;
    s.wi     = normalize(t * (sin_theta * cos(phi)) + b * (sin_theta * sin(phi)) + (-wo) * cos_theta);
    s.weight = SPECTRUM_ONE;                          // phase/pdf = 1 exactly: HG sampling is exact (§2.1)
    s.pdf    = spectrum_average(hg_eval(s.wi, wo, mp)); // scalar; HG is grayscale
    s.flags  = LOBE_MEDIUM;
    return s;
}

float hg_pdf(Direction wi, Direction wo, MediumProperties mp) {
    return spectrum_average(hg_eval(wi, wo, mp));
}
`,rc={id:"hg",glsl:ic,properties:[{name:"phase_g",glslType:"float",source:"phase_g",default:0,storage:"field"}]},ac=`// rayleigh.glsl — Rayleigh scattering model (particles ≪ wavelength; molecular air/sky).
// p(θ) = (3/16π)(1 + cos²θ), with cos measured from the FORWARD (propagation) direction —
// the same convention as hg (do NOT consult pbrt's opposite dot). Symmetric fore/aft, so
// the convention doesn't flip a peak here, but keep it consistent for eval↔sample sync.
// GRAYSCALE: Rayleigh's λ⁻⁴ color lives in the medium's σ_s, not the phase — the phase is
// angular shape only, so it reads no fields (rayleigh has no parameters). Exact sampler
// (weight = 1): the marginal p(μ) = (3/8)(1+μ²) is inverted in closed form (a depressed
// cubic, Cardano). Provides: rayleigh_eval / rayleigh_sample / rayleigh_pdf.

Spectrum rayleigh_eval(Direction wi, Direction wo, MediumProperties mp) {
    float c = dot(wi, -wo);                              // cos from the forward direction
    return Spectrum((3.0 / (16.0 * PI)) * (1.0 + c * c));
}

InteractionSample rayleigh_sample(Direction wo, MediumProperties mp, vec2 xi) {
    // Invert F(μ)=ξ for p(μ)=(3/8)(1+μ²): μ³ + 3μ + (4 − 8ξ) = 0 → depressed cubic with a
    // single real root (discriminant > 0). u = 4ξ−2, D = √(u²+1); root = ∛(u+D) + ∛(u−D).
    float u = 4.0 * xi.x - 2.0;
    float D = sqrt(u * u + 1.0);
    float cos_theta = pow(u + D, 1.0 / 3.0) - pow(D - u, 1.0 / 3.0);   // u−D<0 ⇒ −∛(D−u)
    cos_theta = clamp(cos_theta, -1.0, 1.0);
    float sin_theta = sqrt(max(0.0, 1.0 - cos_theta * cos_theta));
    float phi = TWO_PI * xi.y;
    vec3 t, b;
    build_basis(-wo, t, b);                              // frame around the propagation direction

    InteractionSample s;
    s.wi     = normalize(t * (sin_theta * cos(phi)) + b * (sin_theta * sin(phi)) + (-wo) * cos_theta);
    s.weight = SPECTRUM_ONE;                             // exact: sampled the marginal exactly (§2.1)
    s.pdf    = spectrum_average(rayleigh_eval(s.wi, wo, mp));   // = phase value; grayscale
    s.flags  = LOBE_MEDIUM;
    return s;
}

float rayleigh_pdf(Direction wi, Direction wo, MediumProperties mp) {
    return spectrum_average(rayleigh_eval(wi, wo, mp));
}
`,sc={id:"rayleigh",glsl:ac,properties:[]},at={hg:rc,rayleigh:sc};function oc(e){return at[e]!==void 0}function Mt(e,t){const n=typeof e=="number"?[e]:e;return t.kind==="nonnegative"?n.some(i=>i<0)?"components must be >= 0":null:t.kind==="positive"?n.some(i=>i<=0)?"must be > 0":null:t.kind==="interval"?n.some(i=>!(i>t.min&&i<t.max))?`must be in (${t.min}, ${+t.max.toFixed(6)})`:null:t.kind==="closed-interval"?n.some(i=>!(i>=t.min&&i<=t.max))?`must be in [${t.min}, ${t.max}]`:null:Array.isArray(e)&&Math.hypot(...e)<t.value?`length must be >= ${t.value}`:null}function Ii(e){return{shape:e.glslType==="Spectrum"?"spectrum":"scalar",constraint:e.constraint,role:e.role}}function lc(e,t){const n=i=>{for(const r of i)t.error("invalid-setting",r).add()};for(const[i,r]of Object.entries(e.materials)){if(r.model!=="none")for(const l of H[r.model]?.properties??[])n(ft(r[l.source],Ii(l),`Material '${i}': ${l.source}`));if(r.medium===void 0)continue;const a=qe.medium,s=[["sigma_a",r.medium.sigma_a,{shape:"spectrum",role:a.sigma_a}],["sigma_s",r.medium.sigma_s,{shape:"spectrum",role:a.sigma_s}],["emission",r.medium.emission,{shape:"spectrum",role:a.emission}],["ior",r.medium.ior,{shape:"scalar",role:a.ior}]];for(const[l,u,c]of s){const d=`Material '${i}': medium.${l}`,h=ge(u);if(h){t.error("invalid-setting",`${d} cannot be a ${h.label} value — media take a constant, a {param} or an expression`).add();continue}n(ft(u,c,d))}const o=at[r.medium.model??"hg"];for(const l of o?.properties??[])n(ft(r.medium[l.source],Ii(l),`Material '${i}': medium.${l.source}`))}}function ft(e,t,n){if(e===void 0)return[];const i=ge(e);if(i)return cc(i,e,t,n);if(re(e)){const r=Ln(e,bo);return r===null?[]:[`${n}: the expression has ${r}`]}return Qi(e,t.shape,Ka(t),n,!0)}function cc(e,t,n,i){const r=Ln(t,[e.id]);if(r!==null)return[`${i}: the ${e.label} value has ${r}`];if(n.role===void 0||!e.roles.includes(n.role)){const o=e.roles[0];return[`${i}: ${e.label} is ${/^[aeiou]/.test(o)?"an":"a"} ${o} form`]}const a=[],s=e.fields;if(s!==void 0){const o=Object.keys(s),l=t[e.id];if(typeof l!="object"||l===null||Array.isArray(l)){const c=o.map(d=>s[d].optional?`${d}?`:d);return[`${i}: ${e.label} must be an object { ${c.join(", ")} }`]}const u=Ln(l,o);if(u!==null)return[`${i}: ${e.label} has ${u}`];for(const[c,d]of Object.entries(s)){const h=l[c];h===void 0&&d.optional||a.push(...Qi(h,d.triple?"vec3":"scalar",d.domain,`${i}: ${e.label} ${c}`,d.slider??!1))}}return a.length===0&&e.validate?.(t,i,o=>a.push(o)),a}function Qi(e,t,n,i,r){if(!r||!U(e)){const l=Gn(e,t,n);return l===null?[]:[`${i} ${l}`]}const a=e,s=Ln(a,Js);if(s!==null)return[`${i} {param: '${String(a.param)}'} has ${s}`];const o=eo(a).map(l=>`${i} ${l}`);if(a.default!==void 0){const l=Gn(a.default,t,n);if(l!==null&&o.push(`${i} ${l}`),!Xa(a.default,t))return o;const u=Dt(a.min)?a.min:-1/0,c=Dt(a.max)?a.max:1/0,d=typeof a.default=="number"?[a.default]:a.default;u<=c&&d.some(h=>h<u)&&o.push(`${i} parameter default must be >= min`),u<=c&&d.some(h=>h>c)&&o.push(`${i} parameter default must be <= max`)}for(const[l,u]of[["min",a.min],["max",a.max]]){if(u===void 0)continue;const c=Dt(u)?n===void 0||n.kind==="min-length"?null:Mt(u,n):"must be a finite number";c!==null&&o.push(`${i} parameter ${l} ${c}`)}return o}function Gn(e,t,n){return Xa(e,t)?n===void 0?null:Mt(e,n):`must be ${dc[t]}`}const dc={scalar:"a finite number",spectrum:"a finite number or vec3",vec3:"a finite vec3"};function Xa(e,t){return t==="scalar"?Dt(e):t==="vec3"?wr(e):Dt(e)||wr(e)}function uc(e){if(e!==void 0)return e==="index"?{kind:"positive"}:{kind:"nonnegative"}}function Ka(e){return e.constraint??uc(e.role)}function Dt(e){return typeof e=="number"&&Number.isFinite(e)}function wr(e){return Array.isArray(e)&&e.length===3&&e.every(Dt)}function hc(e){const t=[];for(const[n,i]of Object.entries(e.materials))for(const r of H[i.model]?.properties??[]){if(r.role!=="reflectance")continue;const a=i[r.source],s=ge(a);if(s===void 0||ft(a,Ii(r),"").length>0)continue;const o=s.toRGB(a,r.role,{}),l=Kt(a,r.role);o.some((u,c)=>u!==l[c])&&t.push(`Material '${n}': ${r.source}: its RGB stand-in (${o.map(u=>u.toFixed(3)).join(", ")}) lies outside [0, 1]; RGB renders clip it, spectral renders are exact`)}return t}const mc=`// CIE 1931 observer projected to signed linear sRGB. Matrix and normalization are
// derived from the same tabulated D65 and CMFs used by the spectral lift.
vec3 sensor_response(float lambda, vec2 film, Direction ray_dir) {
    return CIE_XYZ_TO_RGB * spectral_curves(lambda).xyz / CIE_Y_INTEGRAL;
}
`,pc=le.xyzToRGB,fc=[0,1,2].flatMap(e=>pc.map(t=>t[e])),gc={id:"cie1931",colorModels:["spectral"],glsl:`const mat3 CIE_XYZ_TO_RGB = mat3(${fc.join(", ")});
const float CIE_Y_INTEGRAL = ${le.cieYIntegral};
${mc}`},vc=`// Identity RGB response: no exposure or angular weighting.
Spectrum sensor_response(vec2 film, Direction ray_dir) {
    return SPECTRUM_ONE;
}
`,Ya={cie1931:gc,ideal:{id:"ideal",colorModels:["rgb"],glsl:vc}};function Ge(e){return e!==void 0&&e!=="index"}const _c=`// Euclidean Ambient Geometry
// Flat-space geometric operations
// Provides: ambient_geodesic(), ambient_frame(), ambient_dot(), ambient_parallel_transport(),
//           ambient_direction_to()

Point ambient_geodesic(Point origin, Direction dir, float t) {
    return origin + dir * t;
}

// The METRIC-SEAM frame builder: curved-space occupants replace this wholesale, so its
// construction is free to differ from core math's build_basis (the declared-Euclidean
// sampler helper) — the two serve different contracts and need not agree.
Frame ambient_frame(Point p, Direction n) {
    Direction nn = normalize(n);
    Direction t = abs(nn.x) < 0.9 ? Direction(1.0, 0.0, 0.0) : Direction(0.0, 1.0, 0.0);
    t = normalize(t - dot(t, nn) * nn);
    Direction b = cross(nn, t);
    return Frame(p, t, b, nn);
}

float ambient_dot(Direction v1, Direction v2, Point p) {
    return dot(v1, v2);
}

Direction ambient_parallel_transport(Direction v, Point from_p, Point to_p) {
    return v;
}

// The unit direction at \`from\` of the geodesic to \`to\` (the normalized log map). Shadow rays
// are aimed with it at their light point.
Direction ambient_direction_to(Point from, Point to) {
    return normalize(to - from);
}
`,Qa={euclidean:{type:"euclidean",glsl:_c}},bc=`// The running mean — the \`average\` mode's update rule. After n samples have been folded in,
// the next sample x enters with weight 1/(n+1); the first (n = 0) is written as is, so the
// just-cleared \`previous\` is never used.
// Provides: average_update().

vec3 average_update(vec3 previous, vec3 x, int n) {
    if (n == 0) return x;
    float new_weight = 1.0 / (float(n) + 1.0);
    return mix(previous, x, new_weight);
}
`,yc=`// The variance statistic of the running mean (Welford, normalized form). The picture holds
// v = M2/n, the per-channel population variance of the samples; the variance of the
// accumulated MEAN is ≈ v/n, and readers divide (they know n). With v = M2/n both updates have
// the running-average shape: mean' = mix(mean, x, 1/(n+1)) and
// v' = mix(v, (x − mean)·(x − mean'), 1/(n+1)). The cross product (x − mean)·(x − mean') is the
// cancellation-free form; the naive E[x²] − mean² collapses in fp32 on nearly-converged pixels.
// The first sample (n = 0) has no spread: v = 0.
// Provides: variance_update().

vec3 variance_update(vec3 previous, vec3 mean_previous, vec3 mean_new, vec3 x, int n) {
    if (n == 0) return vec3(0.0);
    float new_weight = 1.0 / (float(n) + 1.0);
    vec3 delta = x - mean_previous;
    vec3 delta_new = x - mean_new;
    return mix(previous, delta * delta_new, new_weight);
}
`,wc=`// The latest sample, with no history — the \`oneshot\` mode's update rule. The image updates
// live instead of converging; u_sampleCount still advances, so the RNG stream decorrelates and
// the grain animates. (Distinct from the reserved \`exponential\` mode, a decaying blend.)
// Provides: oneshot_update().

vec3 oneshot_update(vec3 x) {
    return x;
}
`,ni={average:{type:"average",glsl:bc,update:"average_update",readsPrevious:!0,statistics:{variance:{glsl:yc,update:"variance_update",picture:{name:"variance",output:"fragMoment",previous:"u_previousMoment",display:"u_variance",view:"tonemap",formats:["hdr","png"]}}}},oneshot:{type:"oneshot",glsl:wc,update:"oneshot_update",readsPrevious:!1,statistics:{}}};function Za(e){const t=ni[e.type];return t===void 0?null:Object.keys(t.statistics).find(n=>e[n]===!0)??null}const xc=`// albedo.glsl — the albedo guide's sample at the first surface a path reaches.
// The material's albedo fact (generated material_albedo, clamped to [0, 1]) times the path's
// weight on arrival. Every medium arm's arrival weight is an unbiased estimate of the
// transmittance along the camera ray, so the averaged picture is albedo ⊙ transmittance; with
// no medium in front the weight is exactly 1 and this is the plain first-hit albedo.
// Provides: albedo_aov().

vec3 albedo_aov(int mat, Hit hit, Direction wo, MaterialProperties props, Spectrum weight) {
    return material_albedo(mat, hit, props) * weight;
}
`,Ec={name:"albedo",glsl:xc,requires:["material_albedo"],picture:{name:"albedo",output:"fragAlbedo",previous:"u_previousAlbedo",display:"u_albedo",view:"unit",formats:["hdr","png"]}},Sc=`// normal.glsl — the normal guide's sample at the first surface a path reaches.
// The shading normal, faced toward the side the ray arrives from (scene_intersect faces the
// frame by the GEOMETRIC normal, so an interpolated mesh normal can still point away near a
// silhouette), times the channel average of the path's weight on arrival: the averaged
// picture is the normal times the mean transmittance along the camera ray. Not renormalized.
// Provides: normal_aov().

vec3 normal_aov(int mat, Hit hit, Direction wo, MaterialProperties props, Spectrum weight) {
    vec3 n = ambient_dot(hit.frame.n, wo, hit.p) < 0.0 ? -hit.frame.n : hit.frame.n;
    return n * spectrum_average(weight);
}
`,Tc={name:"normal",glsl:Sc,requires:[],picture:{name:"normal",output:"fragNormal",previous:"u_previousNormal",display:"u_normal",view:"signed",formats:["png"]}},rn={albedo:Ec,normal:Tc},Rc=`// Equirect environment CHART (env-as-light D11: a sampler = a chart × a weight policy).
// Provides: env_chart_uv(), env_chart_dir(), env_texel_dOmega(). This file is the chart seam —
// T5's octahedral chart is a drop-in replacement behind the same names. (Unlike octahedral,
// this chart applies u_envRotation inline — it does not call the shared env_rotate_y block.)
// Depends on: equirect_uv (equirect_map.glsl, which the chart descriptor's \`needs\` includes).
//
// ROTATION SIGN: env_chart_uv ADDS the rotation, env_chart_dir SUBTRACTS it — the pair must
// be exact inverses or sample↔pdf and sample↔radiance silently disagree whenever rotation ≠ 0.
// (An earlier reference implementation had them BOTH adding — env-plan pitfall 1. Do not "fix"
// the asymmetry back.)
// Convention: v = 0 at the +Y pole (θ = acos(y)); u is periodic in φ and WRAPPED into [0, 1).
// The mapping itself, with the wrap and the reason for it, is equirect_uv (equirect_map.glsl),
// which the image environment's radiance lookup also reads; env_chart_uv is that mapping.
// Cell sampling is uniform in solid angle; the CDF's luminance/sine weights are
// only an importance heuristic. The exact cell area determines the density.
// METRIC EXEMPTION (trace-loop contract): raw math on world-space directions is deliberate —
// the environment lives on direction-space S², not in scene space (§5.3).

vec2 env_chart_uv(vec3 dir) {
    return equirect_uv(dir);
}

vec3 env_chart_dir(vec2 uv) {
    float phi = (uv.x - 0.5) * TWO_PI - u_envRotation;
    float theta = uv.y * PI;
    float s = sin(theta);
    return vec3(cos(phi) * s, cos(theta), sin(phi) * s);
}

// Exact cell area: (2π/W)(cos θ0 − cos θ1), using the stable difference identity.
float env_texel_dOmega(int j, ivec2 sz) {
    float theta = PI * (float(j) + 0.5) / float(sz.y);
    return (TWO_PI / float(sz.x)) * 2.0 * sin(theta) * sin(0.5 * PI / float(sz.y));
}

// Uniform azimuth and uniform cos(theta) within a cell. Half-angle coordinates
// retain the transverse direction even when the axial component rounds to ±1.
vec3 env_chart_sample(ivec2 cell, vec2 u, ivec2 sz) {
    float phi = ((float(cell.x) + u.x) / float(sz.x) - 0.5) * TWO_PI - u_envRotation;
    bool north = 2 * cell.y < sz.y;
    float row = north ? float(cell.y) : float(sz.y - cell.y - 1);
    float a = sin(0.5 * PI * row / float(sz.y));
    float b = sin(0.5 * PI * (row + 1.0) / float(sz.y));
    float h = mix(a * a, b * b, north ? u.y : 1.0 - u.y);
    float y = (north ? 1.0 : -1.0) * (1.0 - 2.0 * h);
    float r = 2.0 * sqrt(h * (1.0 - h));
    return vec3(r * cos(phi), y, r * sin(phi));
}
`,kc=`// The equirect mapping of direction space: direction → (u, v) = (φ/2π + ½, θ/π), θ = acos(y)
// (v = 0 at the +Y pole), with the azimuth rotation u_envRotation ADDED and u WRAPPED into
// [0, 1). Its inverse, which SUBTRACTS the rotation, is env_chart_dir (equirect.glsl).
// Two readers: the equirect chart (env_chart_uv — the sampler's table coordinates) and the image
// environment's radiance lookup, which reads its equirect map through this mapping whichever
// chart the sampler uses.
// The wrap is required, not cosmetic: the rotation shifts u by up to ±½, and environment_pdf
// turns u into a CDF-table column index, so an unwrapped u would be clamped to the edge column
// and the pdf read from the wrong column over a band of longitudes as wide as the rotation. (The
// radiance lookup would survive an unwrapped u: the map texture repeats horizontally.)
// METRIC EXEMPTION (trace-loop contract): raw math on world-space directions is deliberate —
// the environment lives on direction-space S², not in scene space (§5.3).
// Provides: equirect_uv().

vec2 equirect_uv(vec3 dir) {
    vec3 n = normalize(dir);
    // Azimuth is arbitrary at the poles; choose zero for the exact RNG endpoints.
    float phi = (n.x == 0.0 && n.z == 0.0 ? 0.0 : atan(n.z, n.x)) + u_envRotation;
    float theta = atan(length(n.xz), n.y);
    return vec2(fract(phi * (1.0 / TWO_PI) + 0.5), theta * (1.0 / PI));
}
`,Ac=`// Equal-area octahedral environment CHART (env-as-light T5, plan D11) — pbrt-v4's
// ImageInfiniteLight mapping (Clarberg 2008), Y-up. Drop-in replacement for the equirect
// chart behind the same names: env_chart_uv / env_chart_dir / env_texel_dOmega — modulo
// the rotation rail: this chart rotates via env_rotate_cs/u_envRotCS (CPU-derived cos/sin),
// where equirect applies u_envRotation inline (both disclosed in environment.ts).
//
// EQUAL-AREA is the point: every texel of the N×N table subtends exactly 4π/N² sr — the
// Jacobian is constant, the CDF table needs no sinθ weighting, poles cost nothing.
// LINE-FOR-LINE TWIN of src/engine/loaders/octahedral.ts (the CPU resampler + the vitest
// ground truth) — change one, change both.
// METRIC EXEMPTION (trace-loop contract): raw math on world-space directions is deliberate —
// the environment lives on direction-space S², not in scene space (§5.3).

float env_copysign(float m, float s) {
    return s < 0.0 ? -abs(m) : abs(m);
}

// env_rotate_cs comes from the shared generated block (emitted before any chart).

// Constant Jacobian: 4π / (W·H). (j unused — signature shared with the equirect chart.)
float env_texel_dOmega(int j, ivec2 sz) {
    return (4.0 * PI) / (float(sz.x) * float(sz.y));
}

vec3 env_chart_dir(vec2 uv) {
    float up = 2.0 * uv.x - 1.0;
    float vp = 2.0 * uv.y - 1.0;
    float upAbs = abs(up), vpAbs = abs(vp);

    float signedDistance = 1.0 - (upAbs + vpAbs);   // to the equator fold |u'|+|v'| = 1
    float d = abs(signedDistance);
    float r = 1.0 - d;

    float phi = ((r == 0.0 ? 1.0 : (vpAbs - upAbs) / r) + 1.0) * PI * 0.25;
    float y = env_copysign(1.0 - r * r, signedDistance);
    float cosPhi = env_copysign(cos(phi), up);
    float sinPhi = env_copysign(sin(phi), vp);
    float s = r * sqrt(max(0.0, 2.0 - r * r));
    // rotation: the table is unrotated; a world direction at azimuth φ reads the table at
    // φ + ρ, so decoding table uv must SUBTRACT ρ (the inverse — same discipline as equirect).
    return env_rotate_cs(vec3(cosPhi * s, y, sinPhi * s), vec2(u_envRotCS.x, -u_envRotCS.y));   // −ρ: negate sin
}

vec2 env_chart_uv(vec3 dir) {
    vec3 n = env_rotate_cs(normalize(dir), u_envRotCS);
    float x = abs(n.x), y = abs(n.y), z = abs(n.z);

    float r = sqrt(max(0.0, 1.0 - y));

    float a = max(x, z);
    float b = (a == 0.0) ? 0.0 : min(x, z) / a;
    float phi = atan(b) * (2.0 / PI);
    if (x < z) phi = 1.0 - phi;

    float vv = phi * r;
    float uu = r - vv;
    if (n.y < 0.0) {
        float t = uu; uu = vv; vv = t;
        uu = 1.0 - uu;
        vv = 1.0 - vv;
    }
    uu = env_copysign(uu, n.x);
    vv = env_copysign(vv, n.z);
    return vec2((uu + 1.0) * 0.5, (vv + 1.0) * 0.5);
}

vec3 env_chart_sample(ivec2 cell, vec2 u, ivec2 sz) {
    return env_chart_dir((vec2(cell) + u) / vec2(sz));
}
`,Li={origin:"components/env/equirect/equirect_map.glsl",source:kc},an={equirect:{id:"equirect",glsl:Rc,needs:[Li]},octahedral:{id:"octahedral",glsl:Ac,needs:[]}},ut={map:"env_map",cond:"env_cdf_cond",marg:"env_cdf_marg"},$c={sphere:(e,t)=>{const n=t.center;return Math.hypot(e[0]-n[0],e[1]-n[1],e[2]-n[2])-t.radius},box:(e,t)=>{const n=t.center,i=t.halfSize,r=[0,1,2].map(a=>Math.abs(e[a]-n[a])-i[a]);return Math.hypot(...r.map(a=>Math.max(a,0)))+Math.min(Math.max(r[0],Math.max(r[1],r[2])),0)},cylinder:(e,t)=>{const n=t.center,i=Math.hypot(e[0]-n[0],e[2]-n[2])-t.radius,r=Math.abs(e[1]-n[1])-t.halfHeight;return Math.min(Math.max(i,r),0)+Math.hypot(Math.max(i,0),Math.max(r,0))}};function Ic(e,t,n,i=17,r=1.2){const a=[0,1,2].map(m=>(n.min[m]+n.max[m])/2),s=[0,1,2].map(m=>(n.max[m]-n.min[m])/2*r),o=Math.hypot(...[0,1,2].map(m=>n.max[m]-n.min[m])),l=Math.max(o*1e-4,1e-7);let u=2654435769;const c=()=>(u=u*1664525+1013904223>>>0)/4294967296;let d=0,h=[];for(let m=0;m<i;m++)for(let p=0;p<i;p++)for(let g=0;g<i;g++){const x=[m,p,g].map((E,$)=>a[$]+s[$]*(2*(E/(i-1))-1)),v=[c()-.5,c()-.5,c()-.5],b=Math.hypot(...v)||1,y=v.map(E=>E/b*l),w=Math.abs(e([x[0]+y[0],x[1]+y[1],x[2]+y[2]],t)-e([x[0]-y[0],x[1]-y[1],x[2]-y[2]],t))/(2*l);w>d&&(d=w,h=x)}return{worst:d,at:h}}function Lc(e,t,n,i,r,a=26,s=1.6){const o=[0,1,2].map(h=>(r.min[h]+r.max[h])/2),l=[0,1,2].map(h=>(r.max[h]-r.min[h])/2*s);let u=0,c=0,d=0;for(let h=0;h<a;h++)for(let m=0;m<a;m++)for(let p=0;p<a;p++){const g=[h,m,p].map((v,b)=>o[b]+l[b]*(2*(v/(a-1))-1));if(e(g,t)>=0)continue;u++;const x=n(g,i);x>1e-9&&(c++,d=Math.max(d,x))}return{interior:u,escaped:c,worst:d}}function Pc(e,t){const n=new Map,i=d=>{const h=`${e[d*3]}|${e[d*3+1]}|${e[d*3+2]}`;let m=n.get(h);return m===void 0&&(m=n.size,n.set(h,m)),m},r=new Map;let a=0;for(let d=0;d<t.length;d+=3){const h=t[d]*3,m=t[d+1]*3,p=t[d+2]*3,g=e[h],x=e[h+1],v=e[h+2],b=e[m],y=e[m+1],w=e[m+2],E=e[p],$=e[p+1],P=e[p+2];a+=(g*(y*P-w*$)+x*(w*E-b*P)+v*(b*$-y*E))/6;const q=[i(t[d]),i(t[d+1]),i(t[d+2])];for(let z=0;z<3;z++){const F=q[z],V=q[(z+1)%3];if(F===V)continue;const W=F<V?`${F}_${V}`:`${V}_${F}`;let A=r.get(W);A===void 0&&(A={f:0,b:0},r.set(W,A)),F<V?A.f++:A.b++}}let s=0,o=0,l=0;for(const d of r.values()){const h=d.f+d.b;h===1?s++:h>2?o++:d.f!==1&&l++}const u=s===0&&o===0,c=u&&l===0;return{watertight:u,consistent:c,outward:c&&a>0,boundaryEdges:s,nonManifoldEdges:o,flippedEdges:l,volume:a}}function Mc(e){const t=[1/0,1/0,1/0],n=[-1/0,-1/0,-1/0];for(let i=0;i<e.length;i+=3)for(let r=0;r<3;r++){const a=e[i+r];a<t[r]&&(t[r]=a),a>n[r]&&(n[r]=a)}return{min:t,max:n}}function Xe(e){return 2*Wi(e)}function Dc(e){let t=0,n=0,i=0,r=0;const a=[];for(const h of e.meshes)a.push({vbase:t,tbase:n,nbase:i}),t+=h.vertexCount,n+=h.triCount,i+=Xe(h.triCount);let s=0;const o=[];for(const h of e.batches){const m=r;r+=h.placementTexels*h.instanceCount;const p=h.attrTexels>0?r:-1;r+=h.attrTexels;const g=i;i+=Xe(h.instanceCount),o.push({placementsBase:m,tlasBase:g,attrsBase:p,cwbvhNodesBase:-1,cwbvhRecordsBase:-1})}const l=new Map;for(const h of e.meshLights)l.set(h.meshOrdinal,{wposBase:t,cdfBase:r}),t+=h.vertexCount,r+=h.triCount;e.batches.forEach((h,m)=>{h.cwbvhRecordTexels>0&&(o[m].cwbvhRecordsBase=r,r+=h.cwbvhRecordTexels),h.cwbvhNodeTexels>0&&(o[m].cwbvhNodesBase=s,s+=h.cwbvhNodeTexels)});let u;if(e.sceneTable!==null&&e.sceneTable.leafCount>0){const h=r;r+=e.sceneTable.leafCount;const m=r;r+=e.sceneTable.analyticTexels;const p=i;i+=Xe(e.sceneTable.leafCount),u={leafListBase:h,analyticBase:m,tlasBase:p}}let c;if(e.lightTree!==null&&e.lightTree.count>0){const h=r;r+=e.lightTree.tableTexels;const m=r;r+=e.lightTree.count;const p=i;i+=Xe(e.lightTree.count),c={tableBase:h,trailsBase:m,treeBase:p}}let d;return e.regionMaterials!==null&&e.regionMaterials.count>0&&(d={base:r},r+=Math.ceil(e.regionMaterials.count/4)),{totals:{vertices:t,normals:xr(e),uvs:xr(e),indices:n,nodes:i,records:r,nodesq:s},meshes:a,batches:o,meshLights:l,...u!==void 0?{sceneTable:u}:{},...c!==void 0?{lightTree:c}:{},...d!==void 0?{regionMaterials:d}:{}}}function xr(e){let t=0;for(const n of e.meshes)t+=n.vertexCount;return t}function Tt(e,t,n){if(t>n)throw new Error(`data rail: ${e} packed ${t} texels into a ${n}-texel region — a declared padding bound is wrong (fable-data-rail §4)`)}const Ce=4096;function Ja(e){return Math.max(1,Math.ceil(Math.max(1,e)/Ce))}function ii(e,t,n,i,r){for(let a=0;a<r;a++){const s=(t+a)*4;for(let o=0;o<i;o++)e[s+o]=n[a*i+o]}}function Cc(e){const t=Ja(e);return{data:new Float32Array(Ce*t*4),width:Ce,height:t}}function $e(e,t,n){e.data.set(n,t*4)}function Nc(e){const t=Ja(e);return{data:new Uint32Array(Ce*t*4),width:Ce,height:t}}function Oc(e,t,n){e.data.set(n,t*4)}function ui(e,t,n,i){ii(e.data,t,n,3,i)}function Fc(e,t,n,i){ii(e.data,t,n,2,i)}function Bc(e,t,n,i){ii(e.data,t,n,1,i)}function qc(e,t,n,i){ii(e.data,t,n,3,i)}const zc=`// Pinhole camera
// Requires: u_tanFov (= tan(fov/2)), u_imageSize, u_cameraPosition, u_cameraForward/Right/Up

Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl) {
    // film = continuous sub-pixel point (pixel/ owns the footprint); xiLens unused (no aperture).
    vec2 ndc = (2.0 * film / u_imageSize) - 1.0;
    ndc.x *= u_aspect;   // aspect precomputed on the CPU (u_aspect), not per-ray

    // Look-at frame precomputed on the CPU (components/camera/basis.ts) and shipped as
    // uniforms — no per-ray normalize/cross (the degenerate up-reference guard lives there).
    vec3 forward = u_cameraForward;
    vec3 right = u_cameraRight;
    vec3 up = u_cameraUp;

    vec3 dir = normalize(forward + ndc.x * u_tanFov * right + ndc.y * u_tanFov * up);

    return make_ray(u_cameraPosition, dir, wl);   // unbounded ahead; the far clip (MAX_DIST) is the query's concern
}
`,jc={type:"pinhole",glsl:zc,authoredParams:[{name:"fov",shape:"value-number",required:!0,constraint:{kind:"interval",min:0,max:Math.PI}}]},Gc=`// Thin-lens camera — pinhole geometry + a finite aperture for defocus (depth of field).
// Requires: u_tanFov (= tan(fov/2)), u_imageSize, u_cameraPosition, u_cameraForward/Right/Up,
//           u_aperture (lens radius), u_focusDistance, concentric_disk (core math).
// aperture → 0 collapses exactly to pinhole (the witness's correctness anchor).

Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl) {
    // film = continuous sub-pixel point (pixel/ owns the footprint).
    vec2 ndc = (2.0 * film / u_imageSize) - 1.0;
    ndc.x *= u_aspect;   // aspect precomputed on the CPU (u_aspect), not per-ray

    // Look-at frame precomputed on the CPU (components/camera/basis.ts), shipped as
    // uniforms — no per-ray normalize/cross (the up-reference guard lives there).
    vec3 forward = u_cameraForward;
    vec3 right = u_cameraRight;
    vec3 up = u_cameraUp;

    // The pinhole primary direction through the (jittered) pixel.
    vec3 dir = normalize(forward + ndc.x * u_tanFov * right + ndc.y * u_tanFov * up);

    // Everything on the focus plane (distance u_focusDistance along \`forward\`) images
    // sharply; the primary ray crosses it at t = focusDistance / dot(dir, forward).
    vec3 focus_point = u_cameraPosition + dir * (u_focusDistance / dot(dir, forward));

    // Jitter the ray origin over the lens disk, re-aim at the focus point. aperture = 0
    // gives lens = 0 → origin unchanged, dir → normalize(focus_point − position) = the
    // pinhole ray (exact limit).
    vec2 lens = concentric_disk(xiLens) * u_aperture;
    vec3 origin = u_cameraPosition + lens.x * right + lens.y * up;
    vec3 lens_dir = normalize(focus_point - origin);

    return make_ray(origin, lens_dir, wl);
}
`,Uc={type:"thinlens",glsl:Gc,authoredParams:[{name:"fov",shape:"value-number",required:!0,constraint:{kind:"interval",min:0,max:Math.PI}},{name:"aperture",shape:"number",required:!0,constraint:{kind:"nonnegative"}},{name:"focusDistance",shape:"number",required:!0,constraint:{kind:"positive"}}],controls(e){if(e.type!=="thinlens")throw new Error("thinlens descriptor got a non-thinlens camera");return[{path:"camera.aperture",uniform:"u_aperture",name:"Aperture",default:e.aperture,range:[0,1]},{path:"camera.focusDistance",uniform:"u_focusDistance",name:"Focus Distance",default:e.focusDistance,range:[.1,50]}]}},Hc=`// Equirectangular camera — the full sphere (360°×180°) mapped to the image. No aperture
// (ignores xiLens), no fov (the whole sphere is the frame). Sub-pixel jitter preserved.
// Requires: u_imageSize, u_cameraPosition, u_cameraForward/Right/Up. (No TAN_FOV.)
//
// The image is naturally 2:1 (azimuth spans 2π, elevation spans π); other aspect ratios
// stretch, they don't crop. Center pixel looks along \`forward\`; +x wraps toward \`right\`
// with the seam behind, +y tilts toward \`up\` (top of image = straight up).

Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl) {
    // film = continuous sub-pixel point (pixel/ owns the footprint); xiLens unused.
    vec2 uv = film / u_imageSize;   // [0,1]²

    float phi   = (uv.x - 0.5) * TWO_PI;      // azimuth   [-π, π],   0 = forward
    float theta = (uv.y - 0.5) * PI;          // elevation [-π/2, π/2], 0 = horizon

    // Look-at frame precomputed on the CPU (components/camera/basis.ts), shipped as
    // uniforms — no per-ray normalize/cross (the up-reference guard lives there).
    vec3 forward = u_cameraForward;
    vec3 right = u_cameraRight;
    vec3 up = u_cameraUp;

    // Spherical direction in the look-at frame. f,r,up are orthonormal so this is unit
    // (|ct·(cosφ f + sinφ r) + sinθ up| = √(cos²θ + sin²θ) = 1); normalize guards fp drift.
    float ct = cos(theta);
    vec3 dir = ct * (cos(phi) * forward + sin(phi) * right) + sin(theta) * up;

    return make_ray(u_cameraPosition, normalize(dir), wl);
}
`,Wc={type:"equirect",glsl:Hc},Vc=`// Orthographic camera — parallel projection. Every ray shares the direction \`forward\`; the
// ORIGIN slides over the film plane, sized by u_orthoScale (the world-space half-height of
// the view). No fov, no aperture (ignores xiLens).
// Requires: u_imageSize, u_cameraPosition, u_cameraForward/Right/Up, u_orthoScale.

Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl) {
    vec2 ndc = (2.0 * film / u_imageSize) - 1.0;
    ndc.x *= u_aspect;   // aspect precomputed on the CPU (u_aspect), not per-ray

    // Look-at frame precomputed on the CPU (components/camera/basis.ts), shipped as
    // uniforms — no per-ray normalize/cross (the up-reference guard lives there).
    vec3 forward = u_cameraForward;
    vec3 right = u_cameraRight;
    vec3 up = u_cameraUp;

    // Parallel rays: the origin spans the film plane (half-height u_orthoScale, half-width
    // aspect·u_orthoScale), the direction is constant. No perspective foreshortening.
    vec3 origin = u_cameraPosition + ndc.x * u_orthoScale * right + ndc.y * u_orthoScale * up;
    return make_ray(origin, forward, wl);
}
`,Xc={type:"orthographic",glsl:Vc,authoredParams:[{name:"scale",shape:"number",required:!0,constraint:{kind:"positive"}}],controls(e){if(e.type!=="orthographic")throw new Error("orthographic descriptor got a non-orthographic camera");return[{path:"camera.orthoScale",uniform:"u_orthoScale",name:"Ortho Scale",default:e.scale,range:[.1,20]}]}},Kc=`// Fisheye camera — radial projection. Every fisheye maps the image radially about the
// optical axis: the polar angle off the axis, theta, is a function of the image radius rho.
// The four radial maps below share everything else (frame, azimuth, direction assembly) —
// the compiler aliases FISHEYE_THETA to the one \`projection\` selects (a value #define, like
// TAN_FOV; the r(θ) forms + what each preserves are in fisheye.md). Ignores xiLens.
// Requires: u_imageSize, u_cameraPosition, u_cameraForward/Right/Up,
//           u_fisheyeK (projection-specific radial constant, CPU-precomputed from fov),
//           FISHEYE_THETA (aliased by the compiler to one of the four below).

// theta(rho, K), where K folds the frame-constant transcendental of theta_max on the CPU
// (fisheye.ts) so the map takes NONE per ray. The sin-based maps clamp their asin argument
// so corners (rho > 1) pin at the rim instead of NaN-ing. (equidistant: K = θmax; equisolid:
// K = sin(θmax/2); stereographic: K = tan(θmax/2); orthographic: K = sin(θmax).)
float fisheye_theta_equidistant(float rho, float K)   { return rho * K; }                                 // r = f·θ        angle-linear
float fisheye_theta_equisolid(float rho, float K)     { return 2.0 * asin(clamp(rho * K, 0.0, 1.0)); }    // r = 2f·sin(θ/2) solid-angle-true
float fisheye_theta_stereographic(float rho, float K) { return 2.0 * atan(rho * K); }                     // r = 2f·tan(θ/2) conformal
float fisheye_theta_orthographic(float rho, float K)  { return asin(clamp(rho * K, 0.0, 1.0)); }          // r = f·sin θ     hemisphere flat

Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl) {
    // Aspect-corrected centered coords: |c| = 1 at the top/bottom edge (the inscribed
    // circle rim, where theta = theta_max). Corners (|c| > 1) extend past it.
    vec2 c = (2.0 * film / u_imageSize) - 1.0;
    c.x *= u_aspect;   // aspect precomputed on the CPU

    float rho = length(c);

    // Look-at frame precomputed on the CPU (components/camera/basis.ts), shipped as
    // uniforms — no per-ray normalize/cross (the up-reference guard lives there).
    vec3 forward = u_cameraForward;
    vec3 right = u_cameraRight;
    vec3 up = u_cameraUp;

    if (rho < 1e-6) return make_ray(u_cameraPosition, forward, wl);   // center pixel: on axis

    float theta = FISHEYE_THETA(rho, u_fisheyeK);   // radial map (aliased per projection)
    vec2 t = c / rho;                          // unit azimuth direction in the image plane
    vec3 dir = cos(theta) * forward + sin(theta) * (t.x * right + t.y * up);
    return make_ray(u_cameraPosition, normalize(dir), wl);
}
`,hi="camera.fisheyeFov";function Yc(e,t){const n=t*.5;switch(e){case"equisolid":return Math.sin(n*.5);case"stereographic":return Math.tan(n*.5);case"orthographic":return Math.sin(n);default:return n}}function Er(e){return e==="orthographic"?{max:Math.PI,inclusive:!0}:e==="stereographic"?{max:2*Math.PI,inclusive:!1}:{max:2*Math.PI,inclusive:!0}}const Qc={type:"fisheye",glsl:Kc,authoredParams:[{name:"fov",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"projection",shape:"enum",required:!0,values:["equidistant","equisolid","stereographic","orthographic"]}],validateAuthored(e){const t=e.projection,n=e.fov,{max:i,inclusive:r}=Er(t);return(r?n<=i:n<i)?[]:[`fisheye '${t}' fov must be ${r?"≤":"<"} ${i===Math.PI?"π":"2π"} radians (the full field its radial map can represent; got ${n})`]},controls(e){if(e.type!=="fisheye")throw new Error("fisheye descriptor got a non-fisheye camera");const{max:t,inclusive:n}=Er(e.projection);return[{path:hi,name:"Fisheye FOV",default:e.fov,range:[1,n?t:t*.999]}]},derived(e){if(e.type!=="fisheye")throw new Error("fisheye descriptor got a non-fisheye camera");const t=e.projection;return[{uniform:"u_fisheyeK",type:"float",inputs:[hi],fn:n=>Yc(t,n[hi]??e.fov)}]},defines(e){if(e.type!=="fisheye")throw new Error("fisheye descriptor got a non-fisheye camera");return{FISHEYE_THETA:`fisheye_theta_${e.projection}`}}},Zc=`// Cylindrical panorama camera — the wide "stitched panorama" projection. Wrap a cylinder
// around the camera (axis = up): the horizontal image coordinate is the AZIMUTH (linear, so
// vertical lines stay straight), the vertical is the cylinder HEIGHT (linear in
// h = tan(elevation), the panorama's vertical stretch).
//
// SQUARE PIXELS: both axes share ONE focal length (the cylinder radius in pixels, set by the
// horizontal sweep), so the image is perspectivally correct at ANY window size. The window
// aspect decides how much VERTICAL is visible, it does NOT stretch. Ignores xiLens.
// Requires: u_imageSize, u_cameraPosition, u_cameraForward/Right/Up,
//           u_cylFocal (cylinder radius in pixels = imageSize.x / radians(hfov), CPU-precomputed).

Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl) {
    float f = u_cylFocal;                // cylinder radius in pixels (CPU-precomputed from the width)
    vec2 c = film - 0.5 * u_imageSize;   // centered pixel coords

    float phi = c.x / f;   // azimuth = arc length (c.x px at radius f px)
    float h   = c.y / f;   // cylinder height, SAME f → square pixels; elevation = atan(h)

    // Look-at frame precomputed on the CPU (components/camera/basis.ts), shipped as
    // uniforms — no per-ray normalize/cross (the up-reference guard lives there).
    vec3 forward = u_cameraForward;
    vec3 right = u_cameraRight;
    vec3 up = u_cameraUp;

    // Horizontal part rides the unit cylinder; h·up climbs it.
    vec3 dir = cos(phi) * forward + sin(phi) * right + h * up;
    return make_ray(u_cameraPosition, normalize(dir), wl);
}
`,mi="camera.cylHfov",Jc={type:"cylindrical",glsl:Zc,authoredParams:[{name:"hfov",shape:"number",required:!0,constraint:{kind:"positive"}}],controls(e){if(e.type!=="cylindrical")throw new Error("cylindrical descriptor got a non-cylindrical camera");return[{path:mi,name:"Width (°)",default:e.hfov,range:[30,360]}]},derived(e){if(e.type!=="cylindrical")throw new Error("cylindrical descriptor got a non-cylindrical camera");return[{uniform:"u_cylFocal",type:"float",inputs:[mi,"engine.imageSize"],fn:t=>{const n=t[mi]??e.hfov,i=t["engine.imageSize"];return(i?i[0]:1)/Math.max(n*Math.PI/180,1e-6)}}]}},Pi={pinhole:jc,thinlens:Uc,equirect:Wc,orthographic:Xc,fisheye:Qc,cylindrical:Jc};function ed(e){const t=Pi[e];if(t===void 0)throw new Error(`camera type '${e}' has no descriptor (Validator should have rejected it)`);return t}const td=`// tonemap 'none' — identity curve (raw linear passthrough).
// The display main() applies NO sRGB encode for this occupant (encodesToDisplay=false)
// and exposure is forced to 1.0, so what §11 on-screen radiance probes read is exactly
// what the accumulator holds (clamped to [0,1] only by the 8-bit target). NaN/Inf and
// negatives are sanitized by the shared safe_color() in the display glue.

vec3 none_curve(vec3 x) {
    return x;
}
`,nd={type:"none",glsl:td,curveFn:"none_curve",encodesToDisplay:!1},id=`// tonemap 'reinhard' — the Reinhard operator x/(1+x), per channel.
// HDR-linear → display-linear [0,1]. safe_color, the sRGB OETF (linear_to_srgb),
// exposure, and the display main() are shared/generated glue — this occupant is the
// tone curve only (impl-plan-display Stage 2).

vec3 reinhard_curve(vec3 x) {
    return x / (1.0 + x);
}
`,rd={type:"reinhard",glsl:id,curveFn:"reinhard_curve",encodesToDisplay:!0},ad=`// tonemap 'aces' — Narkowicz fitted approximation of the ACES RRT+ODT filmic curve
// (Krzysztof Narkowicz 2016, "ACES Filmic Tone Mapping Curve"). A cheap one-function fit,
// the filmic workhorse. Output is display-referred LINEAR — the shared sRGB OETF encodes
// it (encodesToDisplay). KNOWN CAVEAT: skews saturated hues toward the fit's primaries;
// 'agx' and 'khronos' are the hue-faithful alternatives.

vec3 aces_curve(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
`,sd={type:"aces",glsl:ad,curveFn:"aces_curve",encodesToDisplay:!0},od=`// tonemap 'agx' — AgX (Troy Sobotka), the Blender-default neutral tone mapping.
// A log-encoded sigmoid with inset/outset matrices: excellent highlight desaturation and
// hue stability, the modern production default. Transcribed from the widely-used "minimal
// AgX" (Benjamin Wrensch) — sRGB working space, 6th-order contrast approximation. The
// outset stage linearizes (pow 2.2), so output is display-referred LINEAR and the shared
// sRGB OETF encodes it (encodesToDisplay).

vec3 agx_contrast_approx(vec3 x) {
    // 6th-order polynomial fit of the AgX sigmoid.
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5    * x4 * x2
           - 40.14   * x4 * x
           + 31.96   * x4
           - 6.868   * x2 * x
           + 0.4298  * x2
           + 0.1191  * x
           - 0.00232;
}

vec3 agx_curve(vec3 color) {
    const mat3 agx_inset = mat3(
        0.842479062253094,  0.0423282422610123, 0.0423756549057051,
        0.0784335999999992, 0.878468636469772,  0.0784336,
        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const mat3 agx_outset = mat3(
         1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
        -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
        -0.0990297440797205, -0.0989611768448433,  1.15107367264116);
    const float min_ev = -12.47393;
    const float max_ev = 4.026069;

    color = agx_inset * color;
    color = clamp(log2(color), min_ev, max_ev);      // log-encode; guards color==0 (→ min_ev)
    color = (color - min_ev) / (max_ev - min_ev);
    color = agx_contrast_approx(color);
    color = agx_outset * color;
    color = pow(max(color, 0.0), vec3(2.2));         // → linear; shared sRGB OETF re-encodes
    return color;
}
`,ld={type:"agx",glsl:od,curveFn:"agx_curve",encodesToDisplay:!0},cd=`// tonemap 'khronos' — the Khronos PBR Neutral Tone Mapper (Khronos 3D Formats WG, 2024).
// Purpose-built for material preview: preserves hue and saturation with no filmic contrast
// swing — the right default when judging material correctness rather than making pretty
// pictures. Output is display-referred LINEAR; the shared sRGB OETF encodes it
// (encodesToDisplay). Transcribed from the Khronos reference implementation.

vec3 khronos_curve(vec3 color) {
    const float startCompression = 0.8 - 0.04;
    const float desaturation = 0.15;

    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;

    float peak = max(color.r, max(color.g, color.b));
    if (peak < startCompression) return color;

    float d = 1.0 - startCompression;
    float newPeak = 1.0 - d * d / (peak + d - startCompression);
    color *= newPeak / peak;

    float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
    return mix(color, newPeak * vec3(1.0), g);
}
`,dd={type:"khronos",glsl:cd,curveFn:"khronos_curve",encodesToDisplay:!0},ud=`// tonemap 'hable' — the Uncharted 2 filmic curve (John Hable, 2010). A classic filmic
// toe/shoulder operator; here at Hable's published constants (white point W = 11.2,
// exposure bias 2.0). Output is display-referred LINEAR; the shared sRGB OETF encodes it
// (encodesToDisplay).

vec3 hable_partial(vec3 x) {
    const float A = 0.15, B = 0.50, C = 0.10, D = 0.20, E = 0.02, F = 0.30;
    return ((x * (A * x + C * B) + D * E) / (x * (A * x + B) + D * F)) - E / F;
}

vec3 hable_curve(vec3 x) {
    const float W = 11.2;
    vec3 current = hable_partial(x * 2.0);
    vec3 whiteScale = vec3(1.0) / hable_partial(vec3(W));
    return current * whiteScale;
}
`,hd={type:"hable",glsl:ud,curveFn:"hable_curve",encodesToDisplay:!0},md=`// tonemap 'gt' — the Gran Turismo curve (Hajime Uchimura, 2017, "HDR theory and the
// float"). A parameterized filmic operator with an explicit linear midsection between a
// power toe and an exponential shoulder; here at Uchimura's default constants. Output is
// display-referred LINEAR; the shared sRGB OETF encodes it (encodesToDisplay).

float gt_channel(float x) {
    const float P = 1.0;   // maximum display brightness
    const float a = 1.0;   // contrast
    const float m = 0.22;  // linear section start
    const float l = 0.4;   // linear section length
    const float c = 1.33;  // black tightness
    const float b = 0.0;   // pedestal

    float l0 = (P - m) * l / a;
    float S0 = m + l0;
    float S1 = m + a * l0;
    float C2 = a * P / (P - S1);
    float CP = -C2 / P;

    float w0 = 1.0 - smoothstep(0.0, m, x);
    float w2 = step(m + l0, x);
    float w1 = 1.0 - w0 - w2;

    float T = m * pow(x / m, c) + b;                 // toe
    float L = m + a * (x - m);                       // linear midsection
    float S = P - (P - S1) * exp(CP * (x - S0));     // shoulder
    return T * w0 + L * w1 + S * w2;
}

vec3 gt_curve(vec3 x) {
    return vec3(gt_channel(x.r), gt_channel(x.g), gt_channel(x.b));
}
`,pd={type:"gt",glsl:md,curveFn:"gt_curve",encodesToDisplay:!0},es={none:nd,reinhard:rd,aces:sd,agx:ld,khronos:dd,hable:hd,gt:pd};function fd(e){return es[e]!==void 0}function ts(e){const t=es[e];if(!t)throw new Error(`tonemap type '${e}' has no descriptor (Validator should have rejected it)`);return t}const Wt=.99,Sr=new Set(Object.entries(H).filter(([,e])=>e?.capabilities.emissive).map(([e])=>e));function gd(e,t,n,i){Qa[e.ambientSpace]===void 0&&i.error("invalid-setting",`Ambient space '${e.ambientSpace}' not yet supported`).add();const r=$i(n,zn(t));n.estimator.directLighting!=="none"&&e.lighting.totalLightCount===0&&!e.environment.samplable&&!r&&i.error("incompatible-options",`Direct lighting '${n.estimator.directLighting}' requested but scene has no lights (a samplable environment counts — image env, or constant with sampleAsLight: true; instanced sphere emitters count under lightSelection 'bvh')`).add();for(let f=0;f<t.lights.length;f++){const _=t.lights[f],S=Y[_.kind];if(S===void 0){i.error("invalid-setting",`Light ${f}: unknown light kind '${_.kind}' (registered kinds: ${Object.keys(Y).join(", ")})`).add();continue}const R=Ta(S,_),T=new Set(["kind","emission",...S.authoredParams.map(D=>D.name)]);for(const D of Object.keys(R))T.has(D)||i.warning("invalid-setting",`Light ${f} (${_.kind}): unknown field '${D}' is ignored (valid: ${[...T].join(", ")})`).add();let I=!0;for(const D of S.authoredParams){const M=R[D.name];if(M===void 0){D.required&&(i.error("invalid-setting",`Light ${f} (${_.kind}): required field '${D.name}' is missing`).add(),I=!1);continue}if(!(D.shape==="number"?typeof M=="number"&&Number.isFinite(M):Array.isArray(M)&&M.length===3&&M.every(X=>typeof X=="number"&&Number.isFinite(X)))){i.error("invalid-setting",`Light ${f} (${_.kind}): field '${D.name}' must be a ${D.shape==="number"?"finite number":"vec3 of finite numbers"}`).add(),I=!1;continue}if(D.constraint!==void 0){const X=Mt(M,D.constraint);X!==null&&i.error("invalid-setting",`Light ${f} (${_.kind}): '${D.name}' ${X}`).add()}}const N=R.emission;if(N===void 0)i.error("invalid-setting",`Light ${f} (${_.kind}): required field 'emission' is missing (Le for area kinds, radiant intensity for delta — scalar broadcasts)`).add();else if(re(N))i.error("invalid-setting",`Light ${f} (${_.kind}): emission cannot be a GLSL expression — a light takes a constant, a {param} or a blackbody`).add();else{const D=S.params.find(M=>M.role!==void 0);for(const M of ft(N,{shape:"spectrum",role:D.role},`Light ${f} (${_.kind}): emission`))i.error("invalid-setting",M).add()}if(I&&S.validateAuthored!==void 0)for(const D of S.validateAuthored(R))i.error("invalid-setting",`Light ${f}: ${D}`).add()}for(let f=0;f<t.objects.length;f++){const _=t.objects[f];Ee(_)||Tr(_,`Object ${f}`,[`objects[${f}]`],i)}kt(t.objects,"objects",i),kt(t.materials,"materials",i),kt(t.lights,"lights",i),kt(t.environment,"environment",i),Mi(t.materials,"materials",i);{const f=new Set;Un(t,f),Un(n.measurement,f);const _=new Map;for(const S of f){wo.includes(S)&&i.error("invalid-setting",`Parameter '${S}' is a reserved builtin channel (engine/app-minted — see RESERVED_PARAM_PATHS); choose another name`).add();const R=yo.find(N=>S.startsWith(N));R!==void 0&&i.error("invalid-setting",`Parameter '${S}' uses the reserved prefix '${R}' (engine/app-minted namespace); choose another name`).add(),(!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(S)||ot(S).includes("__"))&&i.error("invalid-setting",`Parameter '${S}' is not a valid name: use dot-separated identifiers (letters, digits, single underscores), e.g. 'key.tint'`).add();const T=ot(S),I=_.get(T);I!==void 0&&I!==S&&i.error("invalid-setting",`Parameters '${I}' and '${S}' both map to uniform '${T}' — dots and underscores collide in paramToUniform; rename one`).add(),_.set(T,S)}}for(const f of Object.keys(t.materials))/^(0|[1-9][0-9]*)$/.test(f)&&i.error("invalid-setting",`Material name '${f}': integer-like names are reserved (JS iterates integer keys first, scrambling insertion-order material identity)`).add();lc(t,i);for(const[f,_]of Object.entries(t.materials))_.sampleAsLight===!0&&(Rr(t,f)||i.error("invalid-setting",`Material '${f}': sampleAsLight requires a samplable object using it — an analytic ${Object.keys(se).filter(S=>nn(S)!==void 0).join("/")} with constant placement (and, if rotated, a material that does not read uv), or a constant-placement MESH (fable-mesh-lights) — V1-C2: emissive SDF/custom shapes are path-only and still glow`).add(),nt(_.emission)||i.error("invalid-setting",`Material '${f}': sampleAsLight requires CONSTANT nonzero emission in v1 — {param}/procedural emitter power needs the light-registry accessor (deferred)`).add());for(const[f,_]of Object.entries(t.materials)){f.startsWith("__light_")&&i.error("invalid-setting",`Material '${f}': the '__light_' name prefix is reserved for desugared area-light materials — a user material with this prefix would be silently skipped by the light registry`).add();const S=_.emission;if(S!==void 0&&!(H[_.model]?.properties??[]).some(T=>T.source===Ne))for(const T of ft(S,{shape:"spectrum",role:qe.materialEmission},`Material '${f}': emission`))i.error("invalid-setting",T).add();const R=nt(S);!Sr.has(_.model)&&(R||_.model!=="none"&&Bt(S))&&(R&&_.sampleAsLight!==!1&&Rr(t,f)?i.error("invalid-setting",`Material '${f}': model '${_.model}' carries emission but its emission dispatch returns zero — as a samplable light this adds NEE energy BSDF paths never see (pt/pt-nee diverge). Use an emissive-capable model (${[...Sr].join(", ")}) or set sampleAsLight: false`).add():i.warning("invalid-setting",`Material '${f}': emission is set but model '${_.model}' cannot emit (its emission is identically zero) — the value is ignored`).add())}for(const[f,_]of Object.entries(t.materials))_.model==="none"||H[_.model]!==void 0||(_.model==="emissive"?i.error("invalid-setting",`Material '${f}': model 'emissive' is not a model — use emission on a surface model (e.g. lambert with albedo 0), or model 'none' with a medium block for a pure volume region`).add():i.error("invalid-setting",`Material '${f}': unknown material model '${_.model}' (registered models: ${Object.keys(H).join(", ")}; 'none' = no optical surface)`).add());for(const[f,_]of Object.entries(t.materials)){if(_.medium!==void 0){for(const[N,D]of Object.entries(_.medium)){if(!re(D))continue;const M=ga(N);Ge(M)?_.medium.majorant===void 0&&!Ie(_.medium)&&i.error("invalid-setting",`Material '${f}': medium.${N} is a GLSL expression but the medium declares no majorant — heterogeneous media require a density ceiling σ̄ (D1: the rendered medium IS min(σ, σ̄); fable-heterogeneous-media.md). Add majorant: <finite number > 0>`).add():M==="index"||i.error("invalid-setting",`Material '${f}': medium.${N} cannot be a GLSL expression — only σ_a/σ_s/emission (and ior) may vary spatially; phase parameters are constants or {param}`).add()}const S=_.medium.majorant;S!==void 0&&(typeof S!="number"||!Number.isFinite(S)||S<=0?i.error("invalid-setting",`Material '${f}': medium.majorant must be a finite number > 0 (got ${String(S)})`).add():Ie(_.medium)?i.warning("invalid-setting",`Material '${f}': medium.majorant is declared on a DEFLECTING medium — the GRIN walker paces by the ODE, not σ̄, so the ceiling is ignored (impl-plan-grin-media)`).add():qt(_.medium)||i.warning("invalid-setting",`Material '${f}': medium.majorant is declared but every coefficient is constant/{param} — σ̄ derives from the (live) values and the declaration is ignored`).add()),_.medium.model!==void 0&&!oc(_.medium.model)&&i.error("invalid-setting",`Material '${f}': medium.model '${_.medium.model}' is not a registered volume scattering model`).add(),Ie(_.medium)&&ht(_.medium)&&Ke(_.medium)&&i.error("invalid-setting",`Material '${f}': a deflecting medium cannot scatter AND emit in one region yet — remove sigma_s or emission (impl-plan-grin-media: emissive scattering along bent arcs is deferred)`).add(),Ie(_.medium)&&ht(_.medium)&&(re(_.medium.sigma_s)||re(_.medium.sigma_a))&&i.error("invalid-setting",`Material '${f}': a scattering deflecting medium needs CONSTANT (or {param}) coefficients — expression σ along a bent arc is the null-collision-on-curves sequel (impl-plan-grin-media)`).add(),Ie(_.medium)&&_.ior!==void 0&&i.error("invalid-setting",`Material '${f}': ior is authored on both the material and its medium — the medium's ior (the n(x) field) is the ONE interface index, evaluated at the wall point; remove the material-level ior (impl-plan-grin-interface)`).add();const R=_.medium.phase_g,T=R!==void 0&&!re(R)&&U(R)?R:void 0,I=typeof R=="number"?R:T!==void 0&&typeof T.default=="number"?T.default:void 0;I!==void 0&&Math.abs(I)>Wt&&i.error("invalid-setting",`Material '${f}': medium.phase_g = ${I} — |g| must be <= ${Wt} (|g| = 1 NaN-poisons the frame)`).add(),T!==void 0&&(T.min!==void 0&&T.min<-Wt||T.max!==void 0&&T.max>Wt)&&i.warning("invalid-setting",`Material '${f}': medium.phase_g parameter range exceeds ±${Wt} — runtime values near |g| = 1 produce NaN`).add()}_.model==="none"&&_.medium===void 0&&i.error("invalid-setting",`Material '${f}': model 'none' (no optical surface, §3.6) requires a medium block — an object that neither reflects nor participates is invisible, which is an authoring error`).add()}const a=n.estimator.envSelectWeight;a!==void 0&&(typeof a!="number"||!Number.isFinite(a)||a<=0||a>=1?i.error("invalid-setting",`estimator.envSelectWeight must be strictly inside (0, 1) — it is P(sample env) in the two-stage NEE selection (got ${String(a)})`).add():(n.estimator.directLighting==="none"||!e.environment.samplable||e.lighting.totalLightCount===0&&!$i(n,zn(t)))&&i.warning("invalid-setting","estimator.envSelectWeight controls nothing here (needs NEE, a samplable environment, AND finite lights to split selection mass with) — the knob is inert").add());const s=2**31-2,o=f=>typeof f=="number"&&Number.isInteger(f)&&f>=0&&f<=s,l=n.measurement.maxBounces;o(l)||i.error("invalid-setting",`measurement.maxBounces must be an integer from 0 to ${s} — the number of scattering events a path may have (got ${String(l)})`).add();const u=n.measurement.maxNullCrossings;u!==void 0&&!o(u)&&i.error("invalid-setting",`measurement.maxNullCrossings must be an integer from 0 to ${s} — the number of null interfaces a path may cross, its shadow rays included (got ${String(u)})`).add();const c=n.estimator.russianRoulette;if(c!=null&&c.maxSurvival!==void 0){const f=c.maxSurvival;typeof f!="number"||!Number.isFinite(f)||f<=0||f>1?i.error("invalid-setting",`estimator.russianRoulette.maxSurvival must be in (0, 1] — it is the ceiling on the per-bounce survival probability (got ${String(f)})`).add():f===1&&i.warning("invalid-setting","estimator.russianRoulette.maxSurvival = 1 disables the cap: a lossless path (clear glass transmits at weight exactly 1) never dims, so RR can never end it and maxBounces truncation does — the bias this knob exists to replace").add()}const d=n.estimator.envSampler;d!==void 0&&an[d]===void 0&&i.error("invalid-setting",`envSampler '${d}' is not a registered environment chart (registered: ${Object.keys(an).join(", ")})`).add(),n.estimator.envCompensation===!0&&n.estimator.directLighting!=="mis"&&i.error("incompatible-options",`envCompensation requires directLighting 'mis' — a compensated importance table has deliberate pdf-0 regions that only MIS covers unbiasedly (got '${n.estimator.directLighting}')`).add();const h=n.measurement.scattering??"full",m=Object.values(t.materials).some(f=>f.medium!==void 0&&Nt(f.medium,pa(f.medium,h)));if(n.estimator.mediumLightSampling==="equiangular"){n.estimator.directLighting==="mis"&&i.error("incompatible-options","mediumLightSampling 'equiangular' with directLighting 'mis' is reserved — placement-MIS is undesigned (impl-plan-equiangular §3.2); use 'nee'").add(),(t.lights.some(R=>{const T=Y[R.kind];return T!==void 0&&!T.delta})||qn(t).length>0)&&i.error("incompatible-options","mediumLightSampling 'equiangular' supports DELTA lights only in v1 — this scene has samplable area emitters (an area light, or an emissive object sampled as a light; set sampleAsLight: false on its material to keep it path-traced only)").add(),e.environment.samplable&&i.error("incompatible-options","mediumLightSampling 'equiangular' samples delta lights only, so a samplable environment's light scattered in the medium would be lost — set the environment's sampleAsLight: false (it is then path-traced), or use 'vertex'").add();const _=t.lights.find(R=>{const T=Y[R.kind];return T!==void 0&&T.delta&&T.deltaQuery===void 0});_!==void 0&&i.error("incompatible-options",`mediumLightSampling 'equiangular' requires ISOTROPIC delta lights — kind '${_.kind}' declares no delta query (its intensity is direction-dependent; the queried on-axis value would bias the estimate). Use 'vertex', or remove the '${_.kind}' light`).add();const S=Object.entries(t.materials).find(([,R])=>R.medium!==void 0&&Ie(R.medium)&&ht(R.medium));S!==void 0&&i.error("incompatible-options",`mediumLightSampling 'equiangular' cannot place samples inside a DEFLECTING medium (material '${S[0]}' scatters along bent arcs — the straight-segment placement is off the path). Use 'vertex'`).add(),(n.estimator.directLighting==="none"||!e.media.hasScatteringMedia)&&i.warning("invalid-setting","mediumLightSampling 'equiangular' controls nothing here (needs directLighting 'nee' AND scattering media) — the knob is inert").add(),m&&i.error("incompatible-options","mediumLightSampling 'equiangular' does not support media on the null-collision arms — its transmittance factor is the analytic closed form (deferred: ratio-tracked T along the sampled segment); use 'vertex'").add()}const p=n.estimator.volumeSampling;(p==="raymarch"||p==="ratio-tracking")&&i.error("invalid-setting",`volumeSampling '${p}' not supported — use 'analytic' (constant/{param} media, exact) or 'delta-tracking' (heterogeneous media, null-collision)`).add(),p==="delta-tracking"?(n.estimator.directLighting==="mis"&&i.error("incompatible-options","volumeSampling 'delta-tracking' with directLighting 'mis' is reserved — delta tracking's distance pdf is unknowable, so MIS needs the probability-tally machinery (deferred batch); use 'nee' or 'none'").add(),m||i.warning("invalid-setting","volumeSampling 'delta-tracking' controls nothing here — no medium has expression coefficients (or emission with scattering); constant media stay on the analytic arms").add()):m&&i.error("incompatible-options",`This scene has media that need the null-collision arms (expression coefficients, or an emissive scattering medium) but volumeSampling is '${p??"analytic"}' — set estimator.volumeSampling: 'delta-tracking'`).add();const g=n.estimator.lightSelection;if(g!==void 0&&fr[g]===void 0)i.error("invalid-setting",`estimator.lightSelection '${g}' is not a light-selection occupant — registered: ${Object.keys(fr).join(", ")} (default '${Cn}')`).add();else if(g==="bvh"){const f=[...t.lights.filter(S=>Y[S.kind]!==void 0).map(S=>({kind:S.kind})),...qn(t)];f.length===0&&!t.objects.some(S=>Ee(S)&&Tn(S,t))&&i.warning("invalid-setting","estimator.lightSelection 'bvh' controls nothing here (no finite lights in the registry — an env-only or unlit scene never selects) — the knob is inert").add();for(const S of f)Y[S.kind]?.treeBounds===void 0&&i.error("incompatible-options",`estimator.lightSelection 'bvh' (v1) cannot serve light kind '${S.kind}' — it declares no treeBounds fact (unbounded position or rail-resident geometry); registered tree-eligible kinds: ${Object.keys(Y).filter(R=>Y[R].treeBounds!==void 0).join(", ")}. Use 'power' for this scene.`).add();const _=t.lights.find(S=>{const R=S.emission;return ma(R)});_!==void 0&&i.error("incompatible-options",`estimator.lightSelection 'bvh' (v1) requires CONSTANT light emission — a driven emission would need the tree's Φ payload and table rows refit on change (deferred). Use 'power', or make the '${_.kind}' light's emission constant.`).add(),n.estimator.mediumLightSampling==="equiangular"&&i.error("incompatible-options","estimator.lightSelection 'bvh' with mediumLightSampling 'equiangular' is reserved — the delta-light query keeps the CDF path until the medium-vertex tree entry lands (fable-light-bvh §6). Use 'vertex'.").add()}const x=n.estimator.meshTraversal;x!==void 0&&On[x]===void 0?i.error("invalid-setting",`estimator.meshTraversal '${x}' is not a mesh traversal engine — registered: ${Object.keys(On).join(", ")} (default '${ja}')`).add():x!==void 0&&!t.objects.some(pe)&&i.warning("invalid-setting","estimator.meshTraversal controls nothing here (no mesh objects; instanced mesh prototypes always traverse their BLAS) — the knob is inert").add();const v=n.estimator.objectDispatch;if(v!==void 0&&br[v]===void 0&&i.error("invalid-setting",`estimator.objectDispatch '${v}' is not a dispatch regime — registered: ${Object.keys(br).join(", ")} (default '${Ua}')`).add(),v==="unrolled"){const f=t.objects.filter(_=>Ct(_)&&ze(_.type,_.backend)==="sdf").length;f>=Ha&&i.warning("invalid-setting",`estimator.objectDispatch 'unrolled' with ${f} marched objects: the shader emits one march loop PER OBJECT and compile time grows superlinearly (128 objects did not finish compiling on an M1 Pro). 'table' compiles in constant time — drop the pin unless this arm is a deliberate reference.`).add()}const b=n.estimator.instanceAccel;if(b!==void 0&&Fn[b]===void 0)i.error("invalid-setting",`estimator.instanceAccel '${b}' is not an instance traversal — registered: ${Object.keys(Fn).join(", ")} (default '${Ga}')`).add();else if(b!==void 0&&!t.objects.some(Ee))i.warning("invalid-setting","estimator.instanceAccel controls nothing here (no instanced objects) — the knob is inert").add();else if(b==="cwbvh")for(const f of t.objects){if(!Ee(f))continue;const _=tn(f,t)!=="params"?"a frame-tier placement record (mesh prototype / pin / uv-reading material / non-params shape)":f.attributes!==void 0&&Object.keys(f.attributes).length>0?"per-instance attributes":null;_!==null&&i.error("invalid-setting",`estimator.instanceAccel 'cwbvh' (v1) cannot serve batch '${f.name??"<unnamed>"}' — it has ${_}; the cwbvh leaf order excludes these (fable-accel-cwbvh §6). Use 'tlas' for this scene.`).add(),g==="bvh"&&Tn(f,t)&&i.error("incompatible-options",`estimator.instanceAccel 'cwbvh' with lightSelection 'bvh' cannot serve batch '${f.name??"<unnamed>"}' — its instances are tree lights, and light identity (Hit.element -> light_of) is baked in binary-TLAS record order, which the cwbvh leaf permutation does not preserve. Use 'tlas', or set sampleAsLight: false on the batch material.`).add(),jn(f,t)&&i.error("incompatible-options",`estimator.instanceAccel 'cwbvh' cannot serve batch '${f.name??"<unnamed>"}' — its prototype material needs an INTERIOR (transmissive or medium-carrying), and containment descends the binary TLAS in its record order, which the cwbvh leaf permutation does not preserve. Use 'tlas' for this scene.`).add()}const y=n.measurement.camera.type,w=Pi[y];if(w===void 0)i.error("invalid-setting",`Camera type '${y}' not yet supported — no occupant in the camera registry (reserved-not-removed)`).suggest(`Registered cameras: ${Object.keys(Pi).join(", ")}`).add();else{const f=n.measurement.camera,_=w.authoredParams??[],S=new Set(["type","position","target",..._.map(T=>T.name)]);for(const T of Object.keys(f))S.has(T)||i.warning("invalid-setting",`measurement.camera (${y}): unknown field '${T}' is ignored (valid: ${[...S].join(", ")})`).add();let R=!0;for(const T of _){const I=f[T.name];if(I===void 0){T.required&&(i.error("invalid-setting",`measurement.camera (${y}): required field '${T.name}' is missing`).add(),R=!1);continue}const N=T.shape==="value-number"&&U(I)?I.default:I;if(!(T.shape==="enum"?typeof I=="string"&&(T.values??[]).includes(I):T.shape==="vec3"?Fe(I):typeof N=="number"&&Number.isFinite(N))){const M=T.shape==="enum"?`one of ${(T.values??[]).join(" | ")}`:T.shape==="vec3"?"a vec3 of finite numbers":T.shape==="value-number"?"a finite number (or a {param} with a finite default)":"a finite number";i.error("invalid-setting",`measurement.camera (${y}): field '${T.name}' must be ${M}`).add(),R=!1;continue}if(T.constraint!==void 0&&T.shape!=="enum"){const M=Mt(N,T.constraint);M!==null&&i.error("invalid-setting",`measurement.camera (${y}): '${T.name}' ${M}`).add()}if(T.constraint!==void 0&&T.shape==="value-number"&&U(I)){const M=I;for(const[k,X]of[["min",M.min],["max",M.max]]){if(X===void 0)continue;const K=typeof X=="number"&&Number.isFinite(X)?Mt(X,T.constraint):"must be a finite number";K!==null&&i.error("invalid-setting",`measurement.camera (${y}): '${T.name}' slider ${k} ${K}`).add()}(M.min===void 0||M.max===void 0)&&i.warning("invalid-setting",`measurement.camera (${y}): '${T.name}' is {param}-driven without slider bounds — the panel shows a free number box and a value outside the row's domain is not checked; declare min and max`).add()}}if(R&&w.validateAuthored!==void 0)for(const T of w.validateAuthored(f))i.error("invalid-setting",`measurement.camera (${y}): ${T}`).add()}{const f=n.measurement.camera;for(const _ of["position","target"])f[_]!==void 0&&!Fe(f[_])&&i.error("invalid-setting",`measurement.camera.${_} must be a vec3 of finite numbers`).add();Fe(f.position)&&Fe(f.target)&&Math.hypot(f.position[0]-f.target[0],f.position[1]-f.target[1],f.position[2]-f.target[2])<1e-8&&i.error("invalid-setting","measurement.camera position and target coincide — the look-at frame is degenerate (no view direction)").add()}const E=n.measurement.color??"rgb",$=rt[E];if($){const f=n.measurement.sensor??$.defaultSensor,_=Ya[f];(!_||!_.colorModels.includes(E))&&i.error("invalid-setting",`measurement.sensor '${f}' does not support color '${E}'`).add();const S=n.estimator.wavelengths;S!==void 0&&!$.wavelengthSamplers?.[S]&&i.error("invalid-setting",`estimator.wavelengths '${S}' is not supported by color '${E}'`).add();for(const R of E==="spectral"?nc(t):[])i.error("invalid-setting",R).add();for(const R of E==="rgb"?hc(t):[])i.warning("invalid-setting",R).add()}const P=[["scattering",n.measurement.scattering,["full","ignored"]],["shadows",n.measurement.shadows,["opaque-dielectrics"]],["color",n.measurement.color,["rgb","spectral"]],["response",n.measurement.response,["radiance"]]];for(const[f,_,S]of P)_!==void 0&&!S.includes(_)&&i.error("invalid-setting",`measurement.${f} must be one of ${S.map(R=>`'${R}'`).join(" | ")} (got ${JSON.stringify(_)})`).add();const q=n.measurement.aovs;if(q!==void 0){const f=Object.keys(rn);Array.isArray(q)?(q.forEach((_,S)=>{typeof _!="string"||!Object.hasOwn(rn,_)?i.error("invalid-setting",`measurement.aovs: unknown AOV ${JSON.stringify(_)} — known: ${f.map(R=>`'${R}'`).join(", ")}`).add():q.indexOf(_)!==S&&i.error("invalid-setting",`measurement.aovs lists '${_}' twice`).add()}),q.length>0&&(n.measurement.color??"rgb")!=="rgb"&&i.error("invalid-setting","measurement.aovs needs color 'rgb': spectral AOVs are not built yet").add()):i.error("invalid-setting",`measurement.aovs must be a list of AOV names (${f.map(_=>`'${_}'`).join(", ")}) (got ${JSON.stringify(q)})`).add()}c!=null&&c.startDepth!==void 0&&(typeof c.startDepth!="number"||!Number.isInteger(c.startDepth)||c.startDepth<0)&&i.error("invalid-setting",`estimator.russianRoulette.startDepth must be a non-negative integer (got ${String(c.startDepth)})`).add();const z=n.view?.tonemap?.exposure;z!==void 0&&(typeof z!="number"||!Number.isFinite(z)||z<=0)&&i.error("invalid-setting",`view.tonemap.exposure must be a finite number > 0 (got ${String(z)})`).add();const F=t.environment;if(F?.type==="constant")if(re(F.color))i.error("invalid-setting","environment.color cannot be a GLSL expression — a constant sky takes a constant, a {param} or a blackbody; a formula sky is `type: 'procedural'`").add();else for(const f of ft(F.color,{shape:"spectrum",role:qe.sky},"environment.color"))i.error("invalid-setting",f).add();if(F&&F.type!=="none"){const f=F.intensity;f!==void 0&&(typeof f!="number"||!Number.isFinite(f)||f<0)&&i.error("invalid-setting",`environment.intensity must be a finite number >= 0 (got ${String(f)})`).add()}if(F?.type==="procedural"){const f=F.glsl.params;f!==void 0&&(typeof f!="object"||f===null||Object.keys(f).length>0)&&i.error("invalid-setting","environment (procedural): the formula cannot declare params — the sky is baked once into its sampling table, so a live slider would change the radiance without changing the table. Bake-on-change is deferred").add();const _=F.tableSize;_!==void 0&&(!Array.isArray(_)||_.length!==2||!_.every(S=>Number.isInteger(S)&&S>0))&&i.error("invalid-setting",`environment.tableSize must be two positive integers [width, height] (got ${JSON.stringify(_)})`).add()}if(t.ambientMedium!==void 0){const f=t.materials[t.ambientMedium];f===void 0?i.error("missing-material",`ambientMedium references unknown material '${t.ambientMedium}'`).suggest(`Available materials: ${Object.keys(t.materials).join(", ")}`).add():(f.medium===void 0&&i.error("invalid-setting",`ambientMedium '${t.ambientMedium}' has no medium block — the ambient region's material only contributes its medium (§2.4)`).add(),f.model!=="none"&&i.warning("invalid-setting",`ambientMedium '${t.ambientMedium}' has surface model '${f.model}' — the ambient region has no boundary, so the surface model never runs (declare it 'none')`).add())}const V=new Set(Object.values(H).flatMap(f=>f?.properties.filter(_=>_.storage==="region-table").map(_=>_.source)??[]));for(const[f,_]of Object.entries(t.materials)){const S=H[_.model]?.properties.find(R=>R.storage==="region-table");S!==void 0&&re(_[S.source])&&i.error("invalid-setting",`Material '${f}': ${S.source} cannot be a GLSL expression on the surface row — a spatial index is a medium: author it as medium: { ior: <formula> } (fable-variable-ior; use a constant or {param} here)`).add();for(const R of V)S?.source!==R&&_[R]!==void 0&&i.warning("invalid-setting",`Material '${f}': ${R} is ignored for model '${_.model}' (non-transmissive regions are pinned to 1.0 in ${R}_of)`).add();if(_.model==="ggx"&&typeof _.roughness=="number"&&(_.roughness<.032||_.roughness>1)&&i.warning("invalid-setting",`Material '${f}': ggx roughness ${_.roughness} outside [0.032, 1] — below the alpha clamp it renders as 0.032; mirrors belong to a delta model (§3.1)`).add(),_.model!=="none"){const R=new Set(H[_.model]?.properties.map(I=>I.source)??[]),T=new Set(Object.values(H).flatMap(I=>I?.properties.map(N=>N.source)??[]));for(const I of T){const N=_[I];N!==void 0&&U(N)&&!R.has(I)&&i.warning("invalid-setting",`Material '${f}': '${I}' is {param}-driven but model '${_.model}' does not read it — the knob would control nothing (schemas: fable-module-anatomy §3)`).add()}}}t.objects.length===0&&i.error("empty-scene","Scene has no objects — at least one is required (an object-free scene, e.g. a light in fog, is not supported yet)").add();const W=n.estimator.accumulation,A=ni[W.type];A===void 0&&i.error("invalid-setting",W.type==="variance"?"Accumulation type 'variance' is not a mode: write { type: 'average', variance: true }":`Accumulation type '${W.type}' not yet supported`).add(),W.variance!==void 0&&typeof W.variance!="boolean"?i.error("invalid-setting",`estimator.accumulation.variance must be true or false (got ${JSON.stringify(W.variance)})`).add():W.variance===!0&&A!==void 0&&A.statistics.variance===void 0&&i.error("invalid-setting",`Accumulation '${W.type}' does not support variance`).add(),fd(n.view.tonemap.type)||i.error("invalid-setting",`Display/tonemap type '${n.view.tonemap.type}' not yet supported`).add();const C=new Set(Object.keys(t.materials));for(let f=0;f<t.objects.length;f++){const _=t.objects[f],S=Ee(_)?_.prototype.material:_.material;C.has(S)||i.error("missing-material",`Object ${f}: references unknown material '${S}'`).withOriginal("scene",[`objects[${f}]`,"material"]).suggest(`Available materials: ${[...C].join(", ")}`).add()}for(let f=0;f<t.objects.length;f++){const _=t.objects[f];if(!Ee(_))continue;const S=bt(_.placements);if(S===0&&i.error("invalid-setting",`Object ${f} (instanced): placements is empty — nothing to place`).withOriginal("scene",[`objects[${f}]`,"placements"]).add(),Array.isArray(_.placements))if(_.placements.some(T=>Te(T)))i.error("invalid-setting",`Object ${f} (instanced): {param}-driven per-instance placements are not supported in v1 (constant placements only)`).withOriginal("scene",[`objects[${f}]`,"placements"]).add();else{const T=_.placements.findIndex(I=>kr(I)!==null);T>=0&&i.error("invalid-transform",`Object ${f} (instanced): placement ${T}: ${kr(_.placements[T])}`).withOriginal("scene",[`objects[${f}]`,`placements[${T}]`]).add()}else{const T=_.placements,I=(N,D)=>N!==void 0&&N.length!==D*S;if(T.positions.length!==3*S||I(T.sizes,1)||I(T.orientations,4))i.error("invalid-setting",`Object ${f} (instanced): packed placement arrays are not parallel — positions must be 3N, sizes N, orientations 4N for count ${S}`).withOriginal("scene",[`objects[${f}]`,"placements"]).add();else{let N=!0;for(let D=0;D<T.positions.length;D++)if(!Number.isFinite(T.positions[D])){N=!1;break}if(N||i.error("invalid-setting",`Object ${f} (instanced): packed positions contain a non-finite value`).withOriginal("scene",[`objects[${f}]`,"placements"]).add(),T.sizes!==void 0){let D=!0;for(let M=0;M<T.sizes.length;M++)if(!(T.sizes[M]>0)||!Number.isFinite(T.sizes[M])){D=!1;break}D||i.error("invalid-setting",`Object ${f} (instanced): packed sizes must be finite and > 0 (the similarity-scale pin, fable-transforms)`).withOriginal("scene",[`objects[${f}]`,"placements"]).add()}if(T.orientations!==void 0){let D=!0;for(let M=0;M<S;M++){const k=Math.hypot(T.orientations[4*M],T.orientations[4*M+1],T.orientations[4*M+2],T.orientations[4*M+3]);if(Math.abs(k-1)>.001){D=!1;break}}D||i.error("invalid-setting",`Object ${f} (instanced): packed orientations must be unit quaternions ([x,y,z,w], |q| = 1 within 1e-3)`).withOriginal("scene",[`objects[${f}]`,"placements"]).add()}}Xe(S)>Ce*Ce&&i.error("invalid-setting",`Object ${f} (instanced): ${S} instances exceed the nodes-channel ceiling (~${Math.floor((Ce*Ce+2)/4)} per batch at DATA_TEX_WIDTH ${Ce}) — raise the width knob (fable-instance-clouds §8) or split the batch`).withOriginal("scene",[`objects[${f}]`,"placements"]).add()}const R=_.prototype;if(Tr(R,`Object ${f} prototype`,[`objects[${f}]`,"prototype"],i),!pe(R)){const T=ze(R.type,R.backend);T===void 0?i.error("missing-geometry",`Object ${f} (instanced): prototype primitive '${R.type}' is not implemented`).withOriginal("scene",[`objects[${f}]`,"prototype"]).add():T==="sdf"&&se[R.type]?.marchBound==="unbounded"?i.error("invalid-setting",`Object ${f} (instanced): '${R.type}' declares marchBound 'unbounded' — a marched prototype needs a finite bound (the leaf march runs inside it)`).withOriginal("scene",[`objects[${f}]`,"prototype"]).add():Ei(R.type)||i.error("invalid-setting",`Object ${f} (instanced): primitive '${R.type}' declares no local bounds — an instance prototype needs a finite box (the TLAS is built over per-instance world boxes; unbounded primitives cannot be instanced)`).withOriginal("scene",[`objects[${f}]`,"prototype"]).add()}R.transform!==void 0&&i.warning("invalid-setting",`Object ${f} (instanced): the prototype's transform is ignored — placements carry all world placement (impl-plan-instancing)`).withOriginal("scene",[`objects[${f}]`,"prototype"]).add();{const T=t.materials[R.material];if(T!==void 0&&T.sampleAsLight!==!1&&nt(T.emission)){const I=n.estimator.lightSelection??Cn;Tn(_,t)?I!=="bvh"&&n.estimator.directLighting!=="none"&&i.warning("invalid-setting",`Object ${f} (instanced): the batch's emitters are path-found under lightSelection '${I}' — set estimator.lightSelection: 'bvh' to sample them per-instance (fable-light-bvh §7), or sampleAsLight: false to silence this`).withOriginal("scene",[`objects[${f}]`,"prototype"]).add():i.warning("invalid-setting",`Object ${f} (instanced): the batch's emissive material is not samplable — only params-tier SPHERE batches carry per-instance light identity (fable-light-bvh §7); this batch is path-found only. Set sampleAsLight: false to silence this`).withOriginal("scene",[`objects[${f}]`,"prototype"]).add()}}if(_.attributes!==void 0&&Object.keys(_.attributes).length>0){const T=t.materials[R.material]?.model??"",I=H[T]?.properties??[],N=I.filter(M=>M.storage==="field"&&M.source!==Ne).map(M=>M.source);for(const[M,k]of Object.entries(_.attributes)){const X=I.find(de=>de.source===M);if(M===Ne&&!(X!==void 0&&!pe(R)&&R.type==="sphere"&&tn(_,t)==="params")){i.error("invalid-setting",`Object ${f} (instanced): attributes.${M} — per-instance emission is supported only on params-tier SPHERE batches (the light tree's per-instance rows, fable-light-bvh §7.1); this batch is ${pe(R)?"a mesh prototype":`'${R.type}' / frame tier`}`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add();continue}if(X===void 0||X.storage!=="field"){const de=X!==void 0?`${M} is region-indexed (${M}_of) — batches are thin (no interior); dielectric instances await containment`:`not a row of model '${T}' (valid: ${N.join(", ")})`;i.error("invalid-setting",`Object ${f} (instanced): attributes.${M} cannot vary per instance — ${de}`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add();continue}const K=H[T]?.derived?.find(de=>de.inputs.includes(M));if(K!==void 0){i.error("invalid-setting",`Object ${f} (instanced): attributes.${M} feeds the derived field '${K.name}' — per-instance derived rows are deferred (the derived value is computed once per material)`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add();continue}const ve=X.glslType==="Spectrum",be=X.role,Pe=Ka({constraint:X.constraint,role:be}),Me=be===void 0?"":` (${be})`,ye=(de,De)=>{const He=Gn(de,De,void 0);if(He!==null)return He;const dt=Gn(de,De,Pe);return dt===null?null:`${dt}${Me}`};if(k instanceof Float32Array){const de=(ve?3:1)*S;if(k.length!==de)i.error("invalid-setting",`Object ${f} (instanced): attributes.${M} (packed) has ${k.length} floats — a ${ve?"Spectrum":"float"} row over ${S} placements needs ${de}`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add();else{const De=k.findIndex(He=>ye(He,"scalar")!==null);De!==-1&&i.error("invalid-setting",`Object ${f} (instanced): attributes.${M} (packed) [${De}] ${ye(k[De],"scalar")}`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add()}continue}k.length!==S&&i.error("invalid-setting",`Object ${f} (instanced): attributes.${M} has ${k.length} entries for ${S} placements — the arrays must be parallel`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add();const Re=ve?"spectrum":"scalar",ct=k,et=ct.findIndex(de=>ye(de,Re)!==null);et!==-1&&i.error("invalid-setting",`Object ${f} (instanced): attributes.${M}[${et}] ${ye(ct[et],Re)}`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add()}const D=t.objects.findIndex((M,k)=>k!==f&&(Ee(M)?M.prototype.material:M.material)===R.material);D!==-1&&i.error("invalid-setting",`Object ${f} (instanced): material '${R.material}' carries per-instance attributes but is also used by object ${D} — an attribute-carrying batch's material must be exclusive (give the batch its own material)`).withOriginal("scene",[`objects[${f}]`,"attributes"]).add()}}for(let f=0;f<t.objects.length;f++){const _=t.objects[f],S=pe(_)?_.closed===!0?null:"an OPEN mesh (thin surface — declare `closed: true` on watertight geometry to give it an interior)":Ee(_)?jn(_,t)?null:pe(_.prototype)?"an instanced OPEN mesh prototype (declare `closed: true` on watertight geometry to give its instances an interior)":`an instanced batch of zero-thickness '${_.prototype.type}' (no interior to refract into)`:se[_.type]?.thin===!0?`a zero-thickness '${_.type}'`:null;if(S===null)continue;const R=Ee(_)?_.prototype.material:_.material;H[t.materials[R]?.model??""]?.capabilities.transmission&&i.warning("invalid-setting",`Object ${f}: a transmissive material on ${S} has no interior region — it will refract as η = 1`).withOriginal("scene",[`objects[${f}]`,"material"]).add()}for(let f=0;f<t.objects.length;f++){const _=t.objects[f];if(Ee(_))continue;const S=_.transform;if(S){for(const[R,T]of Object.entries(S))(re(T)||typeof T=="object"&&T!==null&&!Array.isArray(T)&&re(T.angle))&&i.error("invalid-transform",`Object ${f}: transform.${R} cannot be a GLSL expression — a spatially-varying transform is deformation, not a placement (fable-transforms §6.1)`).withOriginal("scene",[`objects[${f}]`,`transform.${R}`]).add();if(S.position!==void 0){const R=U(S.position)?S.position.default:S.position;R!==void 0&&!Fe(R)&&i.error("invalid-transform",`Object ${f}: transform.position${U(S.position)?" default":""} must be a vec3 of finite numbers`).withOriginal("scene",[`objects[${f}]`,"transform.position"]).add()}if(S.rotation!==void 0&&vd(S.rotation,f,i),S.scale!==void 0&&_d(S.scale,f,i),Te(S)&&pe(_)){const R=t.materials[_.material];R!==void 0&&R.sampleAsLight!==!1&&nt(R.emission)&&i.error("invalid-transform",`Object ${f}: a {param}-driven transform on a samplable MESH emitter is not supported — the light's world-space vertex/CDF tables are baked under constant placement (fable-mesh-lights §5). Set sampleAsLight: false to keep it path-traced only`).withOriginal("scene",[`objects[${f}]`,"transform"]).add()}if(Te(S)&&!("kind"in _)&&ze(_.type,_.backend)==="analytic"&&nn(_.type)!==void 0){const R=t.materials[_.material];R!==void 0&&R.sampleAsLight!==!1&&nt(R.emission)&&i.error("invalid-transform",`Object ${f}: a {param}-driven transform on a samplable emitter is not supported — light geometry is compiled into the sampler/pdf/power-CDF as constants. Set sampleAsLight: false to keep it path-traced only, or wait for the Value<T> light-params batch (rigid-only)`).withOriginal("scene",[`objects[${f}]`,"transform"]).add()}}}}function Tr(e,t,n,i){if("kind"in e){const u=e.positions.length/3;let c=-1;for(let m=0;m<e.positions.length;m++)if(!Number.isFinite(e.positions[m])){c=m;break}const d=e.positions.length>0&&e.positions.length%3===0&&c<0;c>=0?i.error("invalid-setting",`${t} (mesh): vertex ${Math.floor(c/3)} has a non-finite coordinate (${e.positions[c]})`).withOriginal("scene",[...n,"positions"]).add():d||i.error("invalid-setting",`${t} (mesh): positions length ${e.positions.length} is not a nonzero multiple of 3`).withOriginal("scene",[...n,"positions"]).add();let h=e.indices.length>0&&e.indices.length%3===0;if(!h)i.error("invalid-setting",`${t} (mesh): indices length ${e.indices.length} is not a nonzero multiple of 3`).withOriginal("scene",[...n,"indices"]).add();else if(Number.isInteger(u)){let m=-1;for(let p=0;p<e.indices.length;p++)e.indices[p]>m&&(m=e.indices[p]);m>=u&&(h=!1,i.error("invalid-setting",`${t} (mesh): vertex index ${m} out of range (only ${u} vertices)`).withOriginal("scene",[...n,"indices"]).add())}if(e.normals!==void 0&&e.normals.length!==e.positions.length&&i.error("invalid-setting",`${t} (mesh): normals length ${e.normals.length} must match positions length ${e.positions.length} (one normal per vertex)`).withOriginal("scene",[...n,"normals"]).add(),e.uvs!==void 0&&e.uvs.length!==u*2&&i.error("invalid-setting",`${t} (mesh): uvs length ${e.uvs.length} must be 2× the vertex count (${u*2})`).withOriginal("scene",[...n,"uvs"]).add(),e.closed===!0&&d&&h){const m=Pc(e.positions,e.indices);m.watertight?m.consistent?m.outward||i.error("invalid-setting",`${t} (mesh): closed: true but the winding is INWARD (signed volume ${m.volume.toPrecision(4)} <= 0) — reverse the winding so normals face out`).withOriginal("scene",[...n,"closed"]).add():i.error("invalid-setting",`${t} (mesh): closed: true but ${m.flippedEdges} edge(s) have same-direction winding — faces disagree on which side is out; fix the flipped patch`).withOriginal("scene",[...n,"closed"]).add():i.error("invalid-setting",`${t} (mesh): closed: true but the mesh is not watertight — ${m.boundaryEdges} boundary edge(s), ${m.nonManifoldEdges} non-manifold edge(s); a solid must bound a volume (leave \`closed\` off for open surfaces)`).withOriginal("scene",[...n,"closed"]).add()}return}const r=e.type,a=r!==void 0?se[r]:void 0;if(a!==void 0&&e.backend!==void 0&&(e.backend==="sdf"?!a.provides.sdf:!a.provides.analytic)&&i.error("invalid-setting",`${t}: backend '${e.backend}' pinned but primitive '${r}' does not provide it`).withOriginal("scene",[...n,"backend"]).add(),a?.validateValues!==void 0&&a.params.every(c=>{const d=e.parameters[c.name];return d===void 0?!c.required:c.shape==="number"?typeof d=="number"&&Number.isFinite(d):Fe(d)}))for(const c of a.validateValues(Ye(a,e.parameters)))i.error("invalid-setting",`${t} (${r}): ${c}`).withOriginal("scene",n).add();if(!a||ze(r,e.backend)===void 0)return;const s=e.parameters??{},o=a.params,l=new Map(o.map(u=>[u.name,u]));for(const u of Object.keys(s))l.has(u)||i.warning("invalid-setting",`${t} (${r}): unknown parameter '${u}' is ignored (valid: ${o.map(c=>c.name).join(", ")})`).add();for(const u of o){const c=s[u.name];if(c===void 0){u.required&&i.error("invalid-setting",`${t} (${r}): required parameter '${u.name}' is missing`).add();continue}(u.shape==="number"?typeof c=="number"&&Number.isFinite(c):Array.isArray(c)&&c.length===3&&c.every(h=>typeof h=="number"&&Number.isFinite(h)))?bd(u,c,`${t} (${r}): parameter '${u.name}'`,i):i.error("invalid-setting",`${t} (${r}): parameter '${u.name}' must be a ${u.shape==="number"?"finite number":"vec3 of finite numbers"}`).add()}if(a.local===!0&&a.fieldTwin!==void 0){const u=o.every(d=>{const h=s[d.name];return h===void 0?!d.required:d.shape==="number"?typeof h=="number"&&Number.isFinite(h):Fe(h)}),c=a.marchBound;if(u&&c!==void 0&&c!=="self"&&c!=="unbounded"){const d=Ye(a,e.parameters),h=se[c.type],m=$c[c.type],p=Pt(a.type,d);if(h!==void 0&&m!==void 0&&p!==null){const g=Ye(h,c.values(d)),x=a.fieldTwin,v=Lc((y,w)=>x(y,w),d,m,g,p);v.escaped>0?i.error("invalid-setting",`${t} (${r}): the declared '${c.type}' bound CLIPS the field at these values — ${v.escaped} interior sample(s) fall outside it (worst escape ${v.worst.toPrecision(3)}); enlarge the bound (a loose bound only costs march steps)`).withOriginal("scene",n).add():v.interior===0&&i.warning("invalid-setting",`${t} (${r}): the field has NO interior samples over its bound at these values — the shape may be empty, or the twin may not match the GLSL`).withOriginal("scene",n).add();const b=Ic((y,w)=>x(y,w),d,p);b.worst>1.02&&i.error("invalid-setting",`${t} (${r}): the field OVERESTIMATES distance (sampled slope ${b.worst.toPrecision(3)} at [${b.at.map(y=>y.toPrecision(3)).join(", ")}]) — the marcher can step through walls (terraced-ring artifacts). Use a conservative estimate (the (f, ∇f, H) envelope — fable-sdf-contract §4)`).withOriginal("scene",n).add()}}}}function Rr(e,t){return e.objects.some(n=>(Ct(n)||pe(n))&&n.material===t&&Yi(n,e))}function vd(e,t,n){const i=a=>[`objects[${t}]`,`transform.rotation${a}`],r=(a,s)=>{const o=ji(a);if(o==="not-four-finite-numbers"){n.error("invalid-transform",`Object ${t}: ${s} must be 4 finite numbers [x, y, z, w]`).withOriginal("scene",i("")).add();return}const[l,u,c,d]=a,h=Math.hypot(l,u,c,d);o==="degenerate"?n.error("invalid-transform",`Object ${t}: ${s} is degenerate (norm ${h})`).withOriginal("scene",i("")).add():Math.abs(h-1)>.001&&n.warning("invalid-transform",`Object ${t}: ${s} is not unit (norm ${h.toFixed(4)}) — normalizing`).withOriginal("scene",i("")).add()};if(Array.isArray(e)){r(e,"quaternion rotation");return}if(U(e)){e.default!==void 0&&r(e.default,`rotation param '${e.param}' default`);return}if(typeof e=="object"&&e!==null&&"axis"in e&&"angle"in e){const a=e;(!Fe(a.axis)||Math.hypot(...a.axis)<ya)&&n.error("invalid-transform",`Object ${t}: rotation axis must be a nonzero vec3 of finite numbers (the axis is always constant — drive the angle)`).withOriginal("scene",i(".axis")).add();const s=U(a.angle)?a.angle.default??0:a.angle;(typeof s!="number"||!Number.isFinite(s))&&n.error("invalid-transform",`Object ${t}: rotation angle${U(a.angle)?" default":""} must be a finite number (radians)`).withOriginal("scene",i(".angle")).add();return}n.error("invalid-transform",`Object ${t}: rotation must be axis-angle { axis, angle }, a quaternion [x, y, z, w], or a {param} quaternion`).withOriginal("scene",i("")).add()}function _d(e,t,n){const i=[`objects[${t}]`,"transform.scale"],r=U(e)?null:ba(e);if(r==="nonuniform"){n.error("invalid-transform",`Object ${t}: nonuniform scale is not a transform — a similarity has one scale. Shape stretching belongs in primitive parameters (e.g. box halfSize), not placement`).withOriginal("scene",i).add();return}if(U(e)){e.default!==void 0&&(typeof e.default!="number"||!(e.default>0))&&n.error("invalid-transform",`Object ${t}: transform.scale param default must be > 0`).withOriginal("scene",i).add(),(e.min===void 0||e.min<=0)&&n.warning("invalid-transform",`Object ${t}: driven transform.scale has no positive 'min' — runtime values will be floored at 1e-6; set min > 0 to define the clamp policy`).withOriginal("scene",i).add();return}if(r==="not-a-finite-number"){n.error("invalid-transform",`Object ${t}: transform.scale must be a finite number`).withOriginal("scene",i).add();return}if(r==="not-positive"){n.error("invalid-transform",`Object ${t}: transform.scale must be > 0 (reflections are rejected — a mirror would silently flip the one-sided quad pin and frame handedness)`).withOriginal("scene",i).add();return}Math.abs(Math.log10(e))>2&&n.warning("invalid-transform",`Object ${t}: transform.scale ${e} is extreme — the marched tier's world-space clearances (MARCH_EPSILON, MARCH_CLEARANCE, EPS_INTERFACE) are fixed; consider rescaling the scene`).withOriginal("scene",i).add()}function kr(e){if(e===null||typeof e!="object")return"a placement must be a transform { position?, rotation?, scale? }";const{position:t,rotation:n,scale:i}=e;if(t!==void 0&&!Fe(t))return"position must be a vec3 of finite numbers";if(i!==void 0){const r=ba(i);if(r==="nonuniform")return"scale must be one number (a similarity has one scale; nonuniform scale is not a transform)";if(r!==null)return`scale must be a finite number > 0 (got ${String(i)})`}if(n!==void 0)if(Array.isArray(n)){const r=ji(n);if(r==="not-four-finite-numbers")return"a quaternion rotation must be 4 finite numbers [x, y, z, w]";if(r==="degenerate")return"the quaternion rotation is degenerate (norm ≈ 0)"}else if(typeof n=="object"&&n!==null&&"axis"in n&&"angle"in n){const{axis:r,angle:a}=n;if(!Fe(r)||Math.hypot(...r)<ya)return"the rotation axis must be a nonzero vec3 of finite numbers";if(typeof a!="number"||!Number.isFinite(a))return"the rotation angle must be a finite number (radians)"}else return"rotation must be axis-angle { axis, angle } or a quaternion [x, y, z, w]";return null}function bd(e,t,n,i){if(e.constraint===void 0)return;const r=Mt(t,e.constraint);r!==null&&i.error("invalid-setting",`${n} ${r}`).add()}function Fe(e){return Array.isArray(e)&&e.length===3&&e.every(t=>typeof t=="number")}function Mi(e,t,n){if(!(e===null||typeof e!="object")){if(re(e)){const i=e.params;if(i!==void 0&&!Array.isArray(i)){n.error("invalid-setting",`Expression at '${t}': params must be a list of sliders { param, default, min?, max? }`).add();return}for(const[r,a]of(e.params??[]).entries()){const s=`Expression at '${t}': params[${r}]`,o=U(a)?Qi(a,"scalar",void 0,s,!0):[`${s} must be a slider { param, default, min?, max? }`];for(const l of o)n.error("invalid-setting",l).add();o.length>0||e.source.includes(ot(a.param))||n.warning("invalid-setting",`Expression at '${t}' declares param '${a.param}' but its uniform '${ot(a.param)}' never appears in the source — the slider drives nothing`).add()}return}if(!ArrayBuffer.isView(e)){if(Array.isArray(e)){for(let i=0;i<e.length;i++)Mi(e[i],`${t}[${i}]`,n);return}for(const[i,r]of Object.entries(e))Mi(r,`${t}.${i}`,n)}}}function Un(e,t){if(!(e===null||typeof e!="object")){if(U(e)){typeof e.param=="string"&&t.add(e.param);return}if(!ArrayBuffer.isView(e)){if(Array.isArray(e)){for(const n of e)Un(n,t);return}for(const n of Object.values(e))Un(n,t)}}}function kt(e,t,n){if(typeof e=="number"){Number.isFinite(e)||n.error("invalid-setting",`Scene value '${t}' is not finite (${e})`).add();return}if(!(e===null||typeof e!="object")&&!ArrayBuffer.isView(e)){if(Array.isArray(e)){for(let i=0;i<e.length;i++)kt(e[i],`${t}[${i}]`,n);return}for(const[i,r]of Object.entries(e))kt(r,`${t}.${i}`,n)}}function yd(e,t,n,i){return{severity:e,code:t,message:n,source:i,timestamp:Date.now()}}function wd(e,t){const n={error:0,warning:1,info:2,hint:3},i=n[e.severity]-n[t.severity];if(i!==0)return i;const r=e.location?.file??"",a=t.location?.file??"";if(r!==a)return r.localeCompare(a);const s=e.location?.line??0,o=t.location?.line??0;return s-o}class fn{diagnostic;bag;constructor(t,n,i,r,a){this.bag=t,this.diagnostic=yd(n,i,r,a)}at(t){return this.diagnostic.location=t,this}atLine(t,n,i){return this.diagnostic.location={file:t,line:n,column:i},this}suggest(t,n){return this.diagnostic.suggestions||(this.diagnostic.suggestions=[]),this.diagnostic.suggestions.push({message:t,fix:n}),this}relatedTo(t){return this.diagnostic.relatedInfo||(this.diagnostic.relatedInfo=[]),this.diagnostic.relatedInfo.push(t),this}withSourceText(t){return this.diagnostic.location||(this.diagnostic.location={line:0}),this.diagnostic.location.sourceText=t,this}withOriginal(t,n){return this.diagnostic.location||(this.diagnostic.location={line:0}),this.diagnostic.location.originalLocation={source:t,path:n},this}add(){return this.bag._addDiagnostic(this.diagnostic),this.diagnostic}build(){return this.diagnostic}}class Se{diagnostics=[];defaultSource;constructor(t="unknown"){this.defaultSource=t}error(t,n){return new fn(this,"error",t,n,this.defaultSource)}warning(t,n){return new fn(this,"warning",t,n,this.defaultSource)}info(t,n){return new fn(this,"info",t,n,this.defaultSource)}hint(t,n){return new fn(this,"hint",t,n,this.defaultSource)}addError(t,n){return this.error(t,n).add()}addWarning(t,n){return this.warning(t,n).add()}addDiagnostic(t){this._addDiagnostic(t)}_addDiagnostic(t){this.diagnostics.push(t)}hasErrors(){return this.diagnostics.some(t=>t.severity==="error")}hasWarnings(){return this.diagnostics.some(t=>t.severity==="warning")}isEmpty(){return this.diagnostics.length===0}count(t){return t?this.diagnostics.filter(n=>n.severity===t).length:this.diagnostics.length}getAll(){return[...this.diagnostics]}getSorted(){return[...this.diagnostics].sort(wd)}getErrors(){return this.diagnostics.filter(t=>t.severity==="error")}getWarnings(){return this.diagnostics.filter(t=>t.severity==="warning")}getForFile(t){return this.diagnostics.filter(n=>n.location?.file===t)}merge(t){this.diagnostics.push(...t.diagnostics)}clear(){this.diagnostics=[]}getSummary(){const t=this.count("error"),n=this.count("warning"),i=[];return t>0&&i.push(`${t} error${t!==1?"s":""}`),n>0&&i.push(`${n} warning${n!==1?"s":""}`),i.length>0?i.join(", "):"no issues"}throwIfErrors(){if(this.hasErrors())throw new Hn(this)}}class Hn extends Error{diagnostics;constructor(t){const i=t.getErrors().map(a=>`  - ${a.message}`).join(`
`),r=t.getSummary();super(`Compilation failed (${r}):
${i}`),this.name="CompilationError",this.diagnostics=t}getErrors(){return this.diagnostics.getErrors()}getAll(){return this.diagnostics.getAll()}}function Zi(e){return typeof e=="object"&&e!==null&&"attribute"in e}function je(e){return e.kind==="driven"}const xd=32;function ns(e,t){const n=t.measurement;return{camera:n.camera,ambient:e.ambientSpace?.type??"euclidean",response:n.response??"radiance",maxBounces:n.maxBounces,maxNullCrossings:n.maxNullCrossings??xd,scattering:n.scattering??"full",shadows:n.shadows??"opaque-dielectrics",color:n.color??"rgb",sensor:n.sensor??rt[n.color??"rgb"].defaultSensor,...rt[n.color??"rgb"].version?{colorModelVersion:rt[n.color??"rgb"].version}:{},...n.aovs!==void 0&&n.aovs.length>0?{aovs:[...n.aovs]}:{}}}const Di="accumulation",Ed={radiance:{name:"radiance",output:"fragColor",previous:"u_previous",display:"u_radiance",view:"tonemap",formats:["hdr","png"]}};function Sd(e){const t=e.estimator.accumulation,n=ni[t.type],i=Za(t);return[{facts:Ed[e.measurement.response],role:"main",update:n.update},...i===null?[]:[{facts:n.statistics[i].picture,role:"statistic",update:n.statistics[i].update}],...(e.measurement.aovs??[]).map(a=>({facts:rn[a].picture,role:"aov",update:n.update}))].map(({facts:a,role:s,update:o},l)=>({...a,previous:n.readsPrevious?a.previous:null,attachment:l,role:s,update:o}))}function At(e,t){return{bufferId:`${Di}_${t}`,attachment:e.attachment}}function Rn(e){return e.attachment>0?`${e.bufferId}:${e.attachment}`:e.bufferId}const Td=()=>Object.keys(se);function Rd(e){return e===void 0||e.type==="none"?{type:"none"}:e.type==="constant"?{type:"constant",color:Lt(e.color,[0,0,0]),intensity:e.intensity??1}:e.type==="image"?{type:"image",url:e.url,intensity:e.intensity??1,rotation:e.rotation??0}:{type:"procedural",glsl:e.glsl,intensity:e.intensity??1,rotation:e.rotation??0}}function kd(e,t,n,i){const r=Ad(t,i),a=n.map(l=>Id(e,t,l,r)),s=Ql(a.map(Yl)),o=$d(t,r,s);return{reads:s,placed:o,plans:a.map(l=>({...o,program:l,pipeline:Ld(l)}))}}function Ad(e,t){const n=[];let i=0;for(const[p,g]of Object.entries(e.materials))n.push({id:i++,name:p,model:g.model,values:Ar(g.model,g),medium:g.medium===void 0?null:Md(g.medium)});const r=new Map;for(const p of n)r.set(p.name,p.id);const a=[],s=[],o=[],l=new Map(Vi(e.objects).map((p,g)=>[p,g])),u=new Map(ti(e.objects).map((p,g)=>[p,g]));let c=0;for(const p of e.objects){if(pe(p)){const v=r.get(p.material);s.push({ordinal:l.get(p),index:c++,materialId:v,name:p.name,triCount:p.indices.length/3,smooth:p.normals!==void 0,closed:p.closed===!0,...p.closed===!0?{localBox:Mc(p.positions)}:{},placement:Te(p.transform)?Ci(p.transform,c-1):kn(p.transform)});continue}if(Ee(p)){const v=p.prototype,b=r.get(v.material),y=c++,w=u.get(p),E=qa(e.materials[v.material]?.model??"",p.attributes??{}),$=E.length>0?E:void 0;if(pe(v))o.push({ordinal:w,index:y,materialId:b,name:p.name,instanceCount:bt(p.placements),...$!==void 0?{attributeRows:$}:{},...jn(p,e)?{hasInterior:!0}:{},prototype:{backend:"mesh",triCount:v.indices.length/3,smooth:v.normals!==void 0}});else{const P=ze(v.type,v.backend);if(P===void 0)continue;o.push({ordinal:w,index:y,materialId:b,name:p.name,instanceCount:bt(p.placements),...$!==void 0?{attributeRows:$}:{},...jn(p,e)?{hasInterior:!0}:{},prototype:{backend:"primitive",shapeType:v.type,record:P==="sdf"?"frame":tn(p,e),parameters:Rt(v.type,v.parameters),intersect:P==="sdf"?"march":"closed-form"}})}continue}const g=ze(p.type,p.backend);if(g===void 0){const v=`Object ${e.objects.indexOf(p)}${p.name!==void 0?` ('${p.name}')`:""}`;t.error("missing-geometry",`${v}: primitive '${p.type}' is not implemented yet (available: ${Td().join(", ")})`).add(),c++;continue}const x=r.get(p.material);if(g==="sdf"){const{parameters:v,placement:b}=Pd(p.type,p.parameters,p.transform,c,en(p,e));a.push({index:c++,materialId:x,type:p.type,intersect:"march",name:p.name,parameters:v,placement:b})}else if(Te(p.transform)){const v=c++;a.push({index:v,materialId:x,type:p.type,intersect:"closed-form",name:p.name,parameters:Rt(p.type,p.parameters),placement:Ci(p.transform,v)})}else{const v=en(p,e)?null:Hi(p.type,p.parameters,kn(p.transform)),b=v!==null&&!(Ue(v.residual.rotation)&&v.residual.scale===1&&v.residual.translation[0]===0&&v.residual.translation[1]===0&&v.residual.translation[2]===0);a.push({index:c++,materialId:x,type:p.type,intersect:"closed-form",name:p.name,...v===null?{parameters:Rt(p.type,p.parameters),placement:kn(p.transform)}:b?{parameters:v.parameters,placement:v.residual}:{parameters:v.parameters}})}}const d=Va(e).map((p,g)=>{const x=Y[p.kind];if("authored"in p.source){const w=e.lights[p.source.authored],E=Ta(x,w),$=x.toValues(E,yr(w.emission));if(x.region===void 0)return{id:g,kind:p.kind,values:$};const P=i++;n.push({id:P,name:`__light_${g}`,model:"lambert",values:Ar("lambert",{albedo:[0,0,0],emission:yr(w.emission)}),medium:null});const q=c++;return a.push({index:q,materialId:P,type:x.region.primitive,intersect:"closed-form",parameters:Rt(x.region.primitive,x.region.parameters(E))}),{id:g,kind:p.kind,regionId:q,values:$}}const v=p.source.object,b=w=>n.find(E=>E.id===w).values[Ne];if(p.kind==="mesh"){const w=s.find(P=>P.index===v),E=e.objects[v],$=fl(E.positions,E.indices,w.placement.scale);return{id:g,kind:"mesh",regionId:v,values:{radiance:b(w.materialId),area:$},mesh:{ordinal:w.ordinal,triCount:w.triCount}}}const y=a.find(w=>w.index===v);return{id:g,kind:p.kind,regionId:v,values:x.valuesFromRegion(y.parameters,b(y.materialId))}}),h=Dd(a.filter(p=>p.intersect==="closed-form"),s);for(const p of d)p.powerCtx={worldRadius:h};const m=e.ambientMedium!==void 0?r.get(e.ambientMedium)??-1:-1;return{objects:a,meshes:s,instanceBatches:o,materials:n,lights:d,ambientMedium:m,lightBatches:zn(e)}}function $d(e,t,n){const i=ec(e,n),{tenants:r,batchGeometrySlot:a,table:s}=i,o=Dc(r),l=t.meshes.map(v=>({...v,slot:o.meshes[v.ordinal]})),u=t.instanceBatches.map(v=>({...v,slot:o.batches[v.ordinal],prototype:v.prototype.backend==="mesh"?{...v.prototype,geometrySlot:o.meshes[a[v.ordinal]]}:v.prototype})),c=t.materials.map(v=>({...v,values:{...v.values}}));for(const v of t.instanceBatches){const b=v.attributeRows??[],y=c.find(w=>w.id===v.materialId);b.forEach((w,E)=>{y.values[w.source]={attribute:{batch:v.ordinal,base:o.batches[v.ordinal].attrsBase,slot:E,count:b.length,shape:w.shape}}})}const d=t.lights.map(v=>{const{mesh:b,...y}=v;if(b===void 0)return y;const w=l.find($=>$.ordinal===b.ordinal).slot,E=o.meshLights.get(b.ordinal);return{...y,mesh:{...b,tbase:w.tbase,wposBase:E.wposBase,cdfBase:E.cdfBase}}});let h=t.objects,m;if(s!==null&&o.sceneTable!==void 0){const v=new Set(s.analytic.map(y=>y.sceneIndex)),b=new Set(s.sdf.map(y=>y.sceneIndex));h=t.objects.map(y=>y.intersect==="closed-form"&&v.has(y.index)||b.has(y.index)?{...y,tabled:!0}:y),m={slot:o.sceneTable,regionMaterialsBase:o.regionMaterials?.base??-1,leafCount:s.leaves.length,analyticCount:s.analytic.length,solidCount:s.solidCount,kinds:[...s.kindCodes].map(([y,w])=>({type:y,code:w})),tabledMeshOrdinals:s.leaves.filter(y=>y.kind===1).map(y=>y.ref),sdfRecords:s.sdf.map(y=>({region:y.sceneIndex,type:y.type,solid:y.solid})),sdfKinds:[...s.sdfKindCodes].map(([y,w])=>({type:y,code:w}))}}let p=d.length;const g=t.lightBatches.map(({ordinal:v,count:b})=>{const y={ordinal:v,base:p,count:b};return p+=b,y}),x=o.lightTree!==void 0?{treeBase:o.lightTree.treeBase,tableBase:o.lightTree.tableBase,trailsBase:o.lightTree.trailsBase,strideTexels:d.length>0?Jn(d.map(v=>v.kind)).strideTexels:0,count:p,registryCount:d.length,instanceLights:g}:void 0;return{objects:h,meshes:l,instanceBatches:u,data:{tenants:i,layout:o},...m!==void 0?{sceneTable:m}:{},...x!==void 0?{lightTree:x}:{},materials:c,lights:d,ambientMedium:t.ambientMedium}}function Id(e,t,n,i){const{lights:r,materials:a,objects:s,meshes:o,instanceBatches:l}=i,u=new Set(a.map(f=>f.model)),c=Object.keys(H).filter(f=>u.has(f)),d=r.flatMap(f=>{const _=Y[f.kind]?.emissionCone;if(_===void 0||f.regionId===void 0)return[];const S=s.find(R=>R.index===f.regionId);return S===void 0?[]:[{materialId:S.materialId,..._(f.values)}]}),h=e.environment.samplable,m=n.estimator.lightSelection??Cn,p=$i(n,i.lightBatches),g=e.lighting.totalLightCount>0||h||p,v=n.estimator.directLighting!=="none"&&g?{method:n.estimator.directLighting==="mis"?"mis":"nee",selection:m,...n.estimator.envSelectWeight!==void 0?{envSelectWeight:n.estimator.envSelectWeight}:{}}:null,b=h&&v!==null,y=v?.method==="mis",w=ns(t,n),E=w.scattering,$=n.estimator.volumeSampling??"analytic",P=e.media.hasScatteringMedia&&E==="full"&&($==="analytic"||$==="delta-tracking"),q=a.filter(f=>f.medium!==null&&pa(f.medium,E)).map(f=>f.id),z=f=>q.includes(f.id),F=a.some(f=>f.medium!==null&&Nt(f.medium,z(f))),V=n.estimator.russianRoulette!=null&&a.some(f=>f.medium!==null&&fa(f.medium,z(f))),W=r.some(f=>f.regionId!==void 0)||p,A=n.estimator.objectDispatch??(s.filter(f=>f.intersect==="march").length>=Ha?"table":Ua),C=w.color==="spectral"?Nd(i):{record:null,kinds:new Set};return{dispersion:C.record,spectrumKinds:w.color==="spectral"?Cd(i,t,C.kinds):[],measurement:w,estimator:{wavelengths:oa(rt[w.color],n.estimator.wavelengths),lighting:v,russianRoulette:n.estimator.russianRoulette,volumeSampling:P?$:"none",mediumLightSampling:v!==null&&P?n.estimator.mediumLightSampling??"vertex":"vertex",envSampler:{chart:n.estimator.envSampler??"equirect",compensation:n.estimator.envCompensation??!1},accumulation:{type:n.estimator.accumulation.type,...n.estimator.accumulation.variance===!0?{variance:!0}:{}}},view:{tonemap:n.view.tonemap.type==="none"?{type:"none"}:{type:n.view.tonemap.type,exposure:n.view.tonemap.exposure}},intersection:{classes:{primitive:s.length>0,mesh:o.length>0,instanced:l.length>0},meshTraversal:n.estimator.meshTraversal??ja,instanceAccel:n.estimator.instanceAccel??Ga,objectDispatch:A,anyQuery:v!==null&&!e.media.hasMedia,drivenPlacement:t.objects.some(f=>!Ee(f)&&Te(f.transform))},materials:{models:c,regionLookup:A==="table"?"data":"baked",surfaceEval:v!==null,surfacePdf:y,twoSidedShading:v!==null&&c.some(Aa),...d.length>0?{emissionCones:d}:{},...(w.aovs??[]).some(f=>rn[f].requires.includes("material_albedo"))?{albedo:!0}:{},materialsReadUv:Object.keys(t.materials).some(f=>Ki(f,t))},media:{present:e.media.hasMedia,scatteringArms:P,scatteringMedia:q,heterogeneousArms:F,weightedAbsorptionArms:V,emission:e.media.hasMedia&&e.media.hasEmissiveMedia,nullInterfaces:e.media.hasNullInterfaces,deflecting:a.some(f=>f.medium!==null&&f.medium.ior!==void 0),shadowWalker:e.media.hasMedia&&v!==null,mediumEval:P&&v!==null,mediumPdf:P&&y,models:P?Object.keys(at).filter(f=>Object.values(t.materials).some(_=>_.medium!==void 0&&(_.medium.model??"hg")===f)):[]},emitters:{samplable:W,lightingPdf:W&&v?.method==="mis",driven:v!==null&&r.some(f=>Object.values(f.values).some(ma))},environment:Rd(t.environment),environmentSamplable:b,environmentPdf:b&&y,environmentSelectionLive:b&&(r.length>0||p)}}function Ld(e){const t=Sd(e),n=t[0],i=t.length>1;return{pictures:t,framebuffers:[{id:Di,type:"double_buffer",format:i?t.map(()=>"rgba32f"):"rgba32f"},{id:"screen",type:"screen"},{id:"ldr",type:"texture",format:"rgba8"}],passes:[{role:"pathtracer",inputs:Object.fromEntries(t.filter(r=>r.previous!==null).map(r=>[r.previous,Rn(At(r,"previous"))])),output:i?t.map(r=>{const{bufferId:a,attachment:s}=At(r,"current");return`${a}:${s}`}):Rn(At(n,"current"))},{role:"display",inputs:{...Object.fromEntries(t.map(r=>[r.display,Rn(At(r,"current"))])),...ts(e.view.tonemap.type).encodesToDisplay?{u_blueNoise:"extern:blue_noise"}:{}},output:"screen"}],swaps:[{buffers:[Di]}]}}const kn=Qt;function Ci(e,t){const n=[],i={};let r=!1;const a=b=>{r||(r=!0,console.warn(`driven placement (object ${t}): ${b}`))},s=b=>b.split(".").pop()??b;let o;const l=e.position;if(U(l)){const b=l.default??[0,0,0];n.push(l.param),i[l.param]={type:"vec3",default:b,name:s(l.param),group:"Placement",triggersReset:!0},o=y=>{const w=y[l.param];return Array.isArray(w)&&w.length===3&&w.every(Number.isFinite)?w:b}}else{const b=l??[0,0,0];o=()=>b}let u;const c=e.rotation,d=(b,y)=>{const w=ji(b);return w==="not-four-finite-numbers"?y:w==="degenerate"?(a("degenerate quaternion — using identity"),mt):Yt(b)};if(c===void 0)u=()=>mt;else if(U(c)){const b=d(c.default,mt);n.push(c.param),i[c.param]={type:"vec4",default:b,name:s(c.param),group:"Placement",triggersReset:!0},u=y=>d(y[c.param],b)}else if(Array.isArray(c)){const b=Yt(c);u=()=>b}else{const b=c.axis,y=c.angle;if(U(y)){const w=typeof y.default=="number"&&Number.isFinite(y.default)?y.default:0;n.push(y.param),i[y.param]={type:"float",default:w,name:s(y.param),group:"Placement",triggersReset:!0,...y.min!==void 0&&y.max!==void 0?{range:[y.min,y.max]}:{}},u=E=>{const $=E[y.param];return xi(b,typeof $=="number"&&Number.isFinite($)?$:w)}}else{const w=xi(b,y);u=()=>w}}let h;const m=e.scale;if(U(m)){const b=m.min!==void 0&&m.min>0?m.min:1e-6,y=typeof m.default=="number"&&m.default>0?m.default:1;n.push(m.param),i[m.param]={type:"float",default:y,name:s(m.param),group:"Placement",triggersReset:!0,...m.min!==void 0&&m.max!==void 0?{range:[m.min,m.max]}:{}},h=w=>{const E=w[m.param];return typeof E!="number"||!Number.isFinite(E)||E<b?(typeof E=="number"&&a(`scale ${E} clamped to ${b} (must stay > 0)`),typeof E=="number"&&Number.isFinite(E)?b:y):E}}else{const b=m??1;h=()=>b}const p=b=>Dn({rotation:u(b),translation:o(b),scale:h(b)}).q,g=b=>Dn({rotation:u(b),translation:o(b),scale:h(b)}).ts,x=`u_object${t}PlacementQ`,v=`u_object${t}PlacementTS`;return{kind:"driven",uniformQ:x,uniformTS:v,uniforms:[{name:x,type:"vec4",parameterPath:n[0],parameterPaths:n,default:p({}),compute:p},{name:v,type:"vec4",parameterPath:n[0],parameterPaths:n,default:g({}),compute:g}],parameters:i}}function Pd(e,t,n,i,r=!1){if(Te(n))return{parameters:Rt(e,t),placement:Ci(n,i)};const a=kn(n);if(r){const o=Rt(e,t),l=Q(e).params.filter(c=>c.kind==="point"),u=l.length===1?o[l[0].name]:void 0;return u?{parameters:{...o,[l[0].name]:[0,0,0]},placement:So(a,{rotation:mt,translation:u,scale:1})}:{parameters:o,placement:a}}const s=Hi(e,t,a);return{parameters:s.parameters,placement:s.residual}}function Ar(e,t){const n={};if(e==="none")return n;for(const i of H[e]?.properties??[]){const r=t[i.source];n[i.source]=i.role==="index"&&ge(r)!==void 0?r:i.glslType==="Spectrum"?Lt(r,[i.default,i.default,i.default]):wi(r,i.default)}return n}function Md(e){const t=e.model??"hg",n={};for(const r of at[t]?.properties??[])n[r.source]=wi(e[r.source],r.default);const i=r=>{if(ge(r))throw new Error(`a ${ge(r).label} value reached a medium property (the Validator should have rejected it)`);return r};return{sigma_a:i(Lt(e.sigma_a,[0,0,0])),sigma_s:i(Lt(e.sigma_s,[0,0,0])),model:t,...e.majorant!==void 0?{majorant:e.majorant}:{},emission:i(Lt(e.emission,[0,0,0])),values:n,...e.ior!==void 0?{ior:wi(e.ior,1)}:{}}}function Dd(e,t){let n=0,i=!1;for(const r of e){if(r.placement!==void 0)continue;const a=Pt(r.type,r.parameters)??void 0;a!==void 0&&(n=Math.max(n,Math.hypot(Math.max(Math.abs(a.min[0]),Math.abs(a.max[0])),Math.max(Math.abs(a.min[1]),Math.abs(a.max[1])),Math.max(Math.abs(a.min[2]),Math.abs(a.max[2])))),i=!0)}for(const r of t){if(r.localBox===void 0||je(r.placement))continue;const a=r.placement,s=Math.hypot((r.localBox.max[0]-r.localBox.min[0])/2,(r.localBox.max[1]-r.localBox.min[1])/2,(r.localBox.max[2]-r.localBox.min[2])/2),o=Math.hypot((r.localBox.max[0]+r.localBox.min[0])/2,(r.localBox.max[1]+r.localBox.min[1])/2,(r.localBox.max[2]+r.localBox.min[2])/2);n=Math.max(n,Math.hypot(a.translation[0],a.translation[1],a.translation[2])+a.scale*(s+o)),i=!0}return i?Math.max(n,.001):10}function Cd(e,t,n){const i=new Set(n),r=[...e.materials.flatMap(a=>(H[a.model]?.properties??[]).filter(s=>Ge(s.role)).map(s=>a.values[s.source])),...e.lights.flatMap(a=>Y[a.kind].params.filter(s=>Ge(s.role)).map(s=>a.values[s.name])),...t.environment?.type==="constant"?[t.environment.color]:[]];for(const a of r){const s=ge(a);s!==void 0&&i.add(s.id)}return Bi.filter(a=>i.has(a.id)).map(a=>a.id)}function Nd(e){const t=e.materials.filter(a=>Nn(a.model)!==void 0).map(a=>a.id),n=new Set,i=new Set(e.materials.filter(a=>{const s=Nn(a.model),o=s!==void 0?a.values[s.source]:void 0,l=ge(o);return a.medium?.ior!==void 0||l===void 0||!l.dispersive(o)?!1:(n.add(l.id),!0)}).map(a=>a.id)),r=[...e.objects,...e.meshes.filter(a=>a.closed),...e.instanceBatches.filter(a=>a.hasInterior===!0)].filter(a=>i.has(a.materialId)).map(a=>a.index);return{record:i.size>0?{indexMaterials:t,regions:r}:null,kinds:n}}function pi(e){const t=[];let n=1;for(const i of e){const r=Fd(i.source);t.push({origin:i.origin,startLine:n,endLine:n+r-1}),n+=r}return{source:e.map(i=>i.source).join(`
`),blockMap:t}}function Od(e,t){for(const n of e)if(t>=n.startLine&&t<=n.endLine)return{origin:n.origin,localLine:t-n.startLine+1};return null}function Fd(e){if(e.length===0)return 1;let t=1;for(let n=0;n<e.length;n++)e.charCodeAt(n)===10&&t++;return t}const is=`// Fullscreen triangle vertex shader
// Uses gl_VertexID trick — no VAO needed, draw 3 vertices

void main() {
    float x = float((gl_VertexID & 1) << 2) - 1.0;
    float y = float((gl_VertexID & 2) << 1) - 1.0;
    gl_Position = vec4(x, y, 0.0, 1.0);
}
`,Bd=`// display.glsl — shared display-pass math (compiler-owned, non-swappable).
// safe_color (NaN/Inf + negative sanitize) and the sRGB OETF are FIXED math shared by
// every tonemap occupant, so they live here, not re-pasted per occupant. A tonemap
// occupant supplies ONLY its \`vec3 <id>_curve(vec3)\`; exposure, this math, and the
// display main() are shared/generated glue (impl-plan-display Stage 2).

vec3 safe_color(vec3 c) {
    c = max(c, vec3(0.0));
    bvec3 ok = lessThanEqual(abs(c), vec3(1e19));
    if (!(ok.x && ok.y && ok.z)) return vec3(0.0);
    return c;
}

vec3 linear_to_srgb(vec3 c) {
    vec3 lo = 12.92 * c;
    vec3 hi = 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055;
    bvec3 cutoff = lessThanEqual(c, vec3(0.0031308));
    return mix(hi, lo, vec3(cutoff));
}
`,qd=`// noise.glsl — shared noise primitive (compiler-owned, non-swappable).
// Accessor for the global blue-noise tile bound as \`u_blueNoise\` (a 64x64 RGB8, REPEAT-
// wrapped void-and-cluster tile — see tools/gen-bluenoise.mjs). Returns three INDEPENDENT
// blue-noise values (one per color channel), each spectrally blue (energy at high
// frequencies, a hole near DC) and mutually decorrelated, so RGB dither doesn't correlate
// the channels' quantization error. Consumed by the display dither (view).

vec3 blue_noise(vec2 fragCoord) {
    return texture(u_blueNoise, fragCoord * (1.0 / 64.0)).rgb;   // 64 = BLUE_NOISE_SIZE (gen-bluenoise.mjs)
}
`,zd=`// views.glsl — the data views of the display pass: fixed mappings of non-radiometric pictures
// (components/aov) to display values in [0, 1]. No exposure and no tone curve: these pictures
// are not light. Included only when some picture uses one (ShaderBuilder). Reads linear_to_srgb
// from display.glsl.

// NaN/Inf → 0, signs kept (safe_color's clamp to ≥ 0 would erase half of a normal).
vec3 view_finite(vec3 c) {
    bvec3 ok = lessThanEqual(abs(c), vec3(1e19));
    return (ok.x && ok.y && ok.z) ? c : vec3(0.0);
}

// 'unit': a value in [0, 1] (an albedo), clamped, then sRGB-encoded like any displayed color.
vec3 view_unit(vec3 x) {
    return clamp(linear_to_srgb(clamp(view_finite(x), 0.0, 1.0)), 0.0, 1.0);
}

// 'signed': a value in [−1, 1] (a normal) as 0.5·x + 0.5, clamped; not sRGB-encoded, the usual
// look of a normal map.
vec3 view_signed(vec3 x) {
    return clamp(0.5 * view_finite(x) + 0.5, 0.0, 1.0);
}
`;function jd(e,t,n,i){const r=new Map,a=new Map,s=pi([{origin:"generated:version",source:"#version 300 es"},{origin:"glsl/shared/fullscreen.vert.glsl",source:is}]),o=pi(Gd(e,i)),l=`${t}-main`;r.set(l,{vertex:s.source,fragment:o.source}),a.set(l,o.blockMap);const u=pi(Ud(n,i)),c=`${t}-display`;return r.set(c,{vertex:s.source,fragment:u.source}),a.set(c,u.blockMap),{shaders:r,sourceMaps:a}}function Gd(e,t){return[{origin:"generated:header",source:Vd(e.defines,t)},{origin:"generated:uniforms",source:Xd(e.uniforms,e.textures)},...e.blocks]}function Ud(e,t){const n=ts(e.type),i=e.type==="none"?1:e.exposure??1,r=n.encodesToDisplay;return[{origin:"generated:display-header",source:[rs,"","out vec4 fragColor;","uniform vec2 u_resolution;",...t.map(s=>`uniform sampler2D ${s.display};`),...t.length>1?["uniform int u_picture;"]:[],...r?["uniform sampler2D u_blueNoise;"]:[],`#define DISPLAY_EXPOSURE ${i.toPrecision(8)}`].join(`
`)},{origin:"glsl/shared/display.glsl",source:Bd},...t.some(s=>s.view!=="tonemap")?[{origin:"glsl/shared/views.glsl",source:zd}]:[],...r?[{origin:"glsl/shared/noise.glsl",source:qd}]:[],{origin:`components/tonemap/${n.type}/${n.type}.glsl`,source:n.glsl},{origin:"generated:display-main",source:Hd(n,t)}]}function Hd(e,t){if(t.some(o=>o.view!=="tonemap"))return Wd(e,t);const n=e.encodesToDisplay?`    color = clamp(linear_to_srgb(color), 0.0, 1.0);
    color += (blue_noise(gl_FragCoord.xy) - 0.5) * (1.0 / 255.0);
`:"",[i,...r]=t,a=o=>`texture(${o.display}, uv).rgb`;return["void main() {","    vec2 uv = gl_FragCoord.xy / u_resolution;",...r.length===0?[`    vec3 color = safe_color(${a(i)}) * DISPLAY_EXPOSURE;`]:["    vec3 picture;",...r.map((o,l)=>`    ${l===0?"if":"else if"} (u_picture == ${o.attachment}) picture = ${a(o)};`),`    else picture = ${a(i)};`,"    vec3 color = safe_color(picture) * DISPLAY_EXPOSURE;"],`    color = ${e.curveFn}(color);`,`${n}    fragColor = vec4(color, 1.0);`,"}"].join(`
`)}function Wd(e,t){const n={tonemap:"view_tonemap",unit:"view_unit",signed:"view_signed"},i=o=>`${n[o.view]}(texture(${o.display}, uv).rgb)`,[r,...a]=t;return[...t.some(o=>o.view==="tonemap")?["vec3 view_tonemap(vec3 picture) {","    vec3 color = safe_color(picture) * DISPLAY_EXPOSURE;",`    color = ${e.curveFn}(color);`,...e.encodesToDisplay?["    color = clamp(linear_to_srgb(color), 0.0, 1.0);"]:[],"    return color;","}",""]:[],"void main() {","    vec2 uv = gl_FragCoord.xy / u_resolution;","    vec3 color;",...a.map((o,l)=>`    ${l===0?"if":"else if"} (u_picture == ${o.attachment}) color = ${i(o)};`),`    ${a.length>0?"else ":""}color = ${i(r)};`,...e.encodesToDisplay?["    color += (blue_noise(gl_FragCoord.xy) - 0.5) * (1.0 / 255.0);"]:[],"    fragColor = vec4(color, 1.0);","}"].join(`
`)}const rs=`#version 300 es
precision highp float;
precision highp int;`;function Vd(e,t){const n=[];if(n.push(rs),n.push(""),t.length>1)for(const i of t)n.push(`layout(location = ${i.attachment}) out vec4 ${i.output};`);else n.push(`out vec4 ${t[0].output};`);n.push("");for(const[i,r]of Object.entries(e))n.push(r===""?`#define ${i}`:`#define ${i} ${r}`);return n.join(`
`)}function Xd(e,t=[]){const n=[];n.push("// Uniforms");for(const i of e)i.type==="float[]"?n.push(`uniform float ${i.name}[${i.arrayLength}];`):n.push(`uniform ${i.type} ${i.name};`);for(const i of t){const r=i.samplerType==="usampler2D"||i.precision==="highp"?"highp ":"";n.push(`uniform ${r}${i.samplerType??"sampler2D"} ${i.name};`)}return n.join(`
`)}function Kd(e,t){const n=[],i={},r={},a=[],s=new Map,o=[],l=new Map,u=new Map;for(const d of e)for(const h of d.provides){const m=u.get(h.name);if(m!==void 0){t.addError("seam-conflict",`Seam '${h.name}' provided by both '${m}' and '${d.feature}' — one definition per seam`);continue}u.set(h.name,d.feature)}const c=new Set;for(const d of e)for(const h of d.requires)c.add(h),u.has(h)||t.addError("seam-missing",`Feature '${d.feature}' requires seam '${h}' but no feature provides it`);for(const d of e)for(const h of d.provides)!h.componentScoped&&!c.has(h.name)&&t.addWarning("seam-unused",`Feature '${d.feature}' provides seam '${h.name}' but nothing requires it — dead generated code (gate its emission on the Planner decision that links it)`);for(const d of e){n.push(...d.blocks),Object.assign(i,d.defines),Object.assign(r,d.parameters);for(const h of d.uniforms){const m=s.get(h.name);if(m){(m.type!==h.type||m.parameterPath!==h.parameterPath)&&t.addError("uniform-conflict",`Conflicting uniform '${h.name}': ${m.type} ${m.parameterPath} vs ${h.type} ${h.parameterPath}`);continue}s.set(h.name,h),a.push(h)}for(const h of d.textures){const m=l.get(h.name);if(m){m.source!==h.source&&t.addError("texture-conflict",`Conflicting texture '${h.name}': ${m.source} vs ${h.source}`);continue}l.set(h.name,h),o.push(h)}}return{blocks:n,defines:i,uniforms:a,parameters:r,textures:o}}function fe(e){return{feature:e,blocks:[],defines:{},uniforms:[],parameters:{},textures:[],provides:[],requires:[]}}function ri(e,t,n={}){if(Zi(e)){if(n.instance===void 0)throw new Error("emitValue: a per-instance value reached a site with no instance index in scope");const{base:i,slot:r,count:a,shape:s}=e.attribute,o=Vl(n.instance,r,a,i);return s==="vec3"?`${o}.xyz`:`${o}.x`}if(ge(e))throw new Error(`emitValue: a ${ge(e).label} value reached a plain-value site — spectrum slots emit through their kind`);return U(e)?ot(e.param):re(e)?(n.exprFormat??(i=>i.source))(e):t(e)}function Oe(e,t,n,i,r,a,s=!1,o="rgb",l){if(re(e)){for(const h of e.params??[]){if(a.has(h.param))continue;a.add(h.param),i.push({name:ot(h.param),type:"float",parameterPath:h.param,default:h.default});const m=h.param.split(".");r[h.param]={type:"float",default:h.default,name:$r(m[m.length-1]),group:m.length>1?m[0]:void 0,triggersReset:!0,...h.min!==void 0&&h.max!==void 0?{range:[h.min,h.max]}:{}}}return}const u=ge(e);if(u){if(o==="spectral"){u.mint?.(e,{uniforms:i,parameters:r,seen:a,mint:(g,x,v,b)=>Oe(g,x,v,i,r,a,b)});return}const h={};u.mint?.(e,{uniforms:[],parameters:h,seen:new Set,mint:(g,x,v,b)=>Oe(g,x,v,[],h,new Set,b)});for(const[g,x]of Object.entries(h))r[g]??=x;const m=u.liveParams(e);if(m.length===0)return;if(l===void 0)throw new Error(`mintValueUniform: a live ${u.label} value in an RGB program needs its setting's role`);const p=as(e,l);if(a.has(p))return;a.add(p),i.push({name:p,type:l==="index"?"float":"vec3",parameterPath:m[0],parameterPaths:m,default:Kt(e,l),compute:g=>Kt(e,l,g)});return}if(!U(e))return;const c=e.param;if(a.has(c))return;a.add(c),i.push({name:ot(c),type:t,parameterPath:c,default:e.default,...t==="vec3"?{compute:h=>{const m=h[c]??e.default;return typeof m=="number"?[m,m,m]:m}}:{}});const d=c.split(".");r[c]={type:n,...s&&n==="color"?{hdr:!0}:{},default:e.default,name:$r(d[d.length-1]),group:d.length>1?d[0]:void 0,triggersReset:!0,...e.min!==void 0&&e.max!==void 0?{range:[e.min,e.max]}:{}}}function $r(e){return e.length?e[0].toUpperCase()+e.slice(1):e}function as(e,t){return`u_standin_${Yd(`${t}:${JSON.stringify(e)}`)}`}function Yd(e){let t=2166136261;for(let n=0;n<e.length;n++)t^=e.charCodeAt(n),t=Math.imul(t,16777619);return(t>>>0).toString(16).padStart(8,"0")}function Qd(e,t,n){return`color_lift_${t}(${e}, ${n})`}function st(e){return{kind:"glsl",source:e}}function ss(e,t){return{role:e,wl:t.wl,bind:(n,i)=>ri(n,i,{instance:t.instance}),lift:n=>Qd(n,e,t.wl)}}function os(e,t,n){const i=ge(e);return n.color==="spectral"||i===void 0?e:i.liveParams(e).length===0?Kt(e,t):st(as(e,t))}function Le(e,t,n){const i=os(e,t,n);return Ft(i).emit(i,ss(t,n))}function sn(e,t){const n={wl:"wl",color:t},i=os(e,"index",n);return Ft(i).emit(i,ss("index",n))}function Zd(e){return Ge(e.role)?"Spectrum":e.shape==="number"?"float":e.kind==="point"?"Point":e.kind==="direction"?"Direction":"vec3"}function ls(e,t){return[`struct ${e} {`,...t.map(n=>`    ${Zd(n)} ${n.name};`),"};"].join(`
`)}function cs(e,t){return Ge(e.role)?Le(e.default,e.role,t):G(e.default)}function Wn(e){const t=new Map;for(const n of e)for(const i of n){if(i.storage!=="field")continue;const r=t.get(i.name);if(r===void 0)t.set(i.name,i);else if(r.glslType!==i.glslType)throw new Error(`schema: field '${i.name}' declared as ${r.glslType} and ${i.glslType} (Validator should have rejected)`)}return[...t.values()]}function Ir(e,t,n=[]){const i=[`// Generated ${e} — the union of fields the models PRESENT read (§3.4)`];i.push(`struct ${e} {`),i.push("    Wavelengths wl;");for(const r of n)i.push(`    ${r}`);for(const r of t)i.push(`    ${r.glslType} ${r.name};`);return i.push("};"),i.join(`
`)}const Jd=`// RNG — counter-based pcg hash, dimension-indexed (contracts §2.11)
// Provides: rng_init(), random(), random2()
//
// Counter-based (not stateful) so the sample stream is an addressable field,
// keeping the §2.9 stratification/QMC door a drop-in: rng_dim is the dimension
// index; a later QMC swap replaces pcg4d(base, dim) with sobol(sampleIndex, dim).

uint rng_base;   // per (pixel, sample, reset) seed
uint rng_dim;    // dimension / draw index

// Jarzynski–Olano "Hash Functions for GPU Rendering" — pcg4d
uvec4 pcg4d(uvec4 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
    v ^= v >> 16u;
    v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
    return v;
}

// Seed on two independent axes: sampleCount (within a converging render) and
// resetSalt (bumped per accumulation reset — kills replay + frozen-motion noise).
void rng_init(uvec2 pixel, uint sampleCount, uint resetSalt) {
    rng_base = pcg4d(uvec4(pixel, sampleCount, resetSalt)).x;
    rng_dim = 0u;
}

uint rng_u32() {
    return pcg4d(uvec4(rng_base, rng_dim++, 0u, 0u)).x;
}

// Top 24 bits scaled by 2^-24: exactly representable, guaranteed in [0, 1).
// (Dividing the full u32 by 2^32-1 rounds values near the top UP to >= 1.0,
// which NaN-poisons sqrt(1-xi) in cosine sampling and overruns CDF selection.)
float random() {
    return float(rng_u32() >> 8) * (1.0 / 16777216.0);
}

vec2 random2() {
    return vec2(random(), random());
}
`,eu={pcg4d:{glsl:Jd}},tu=`// Component-wise transport operations; no RGB luminance weights.
const Spectrum SPECTRUM_ZERO = Spectrum(0.0);
const Spectrum SPECTRUM_ONE = Spectrum(1.0);

float spectrum_average(Spectrum s) {
    float sum = s[0];
    for (int i = 1; i < SPECTRUM_N; ++i) sum += s[i];
    return sum * (1.0 / float(SPECTRUM_N));
}

float spectrum_max(Spectrum s) {
    float m = s[SPECTRUM_N - 1];
    for (int i = SPECTRUM_N - 2; i >= 0; --i) m = max(s[i], m);
    return m;
}

bool spectrum_is_black(Spectrum s) {
    return all(lessThanEqual(s, SPECTRUM_ZERO));
}

// Uniform selection among the transport channels; u is in [0,1).
int spectrum_sample_channel(float u) {
    return min(int(u * float(SPECTRUM_N)), SPECTRUM_N - 1);
}
`,nu=`// Core struct definitions
// Provides: Ray, Hit, Frame, LightSample, MaterialProperties

#define Point vec3
#define Direction vec3

// A geodesic seed: a position + unit direction (a point of the unit tangent bundle). No search
// interval — the far bound is the QUERY's concern, not the ray's: nearest-hit shrinks hit.t;
// occlusion takes a maxDist argument. See docs/trace-loop-contract.md.
// Current wavelengths travel with the seed; throughput and radiance belong to the path.
struct Ray {
    Point origin;
    Direction direction;
    Wavelengths wl;
};

struct Frame {
    Point p;
    Direction t;
    Direction b;
    Direction n;
};

struct Hit {
    Wavelengths wl;     // arrival wavelengths, inherited from the intersected ray
    float t;
    Point p;
    Frame frame;        // shading frame; n oriented toward region_from (§4.1)
    Direction ng;       // GEOMETRIC normal of the surface actually hit, oriented like frame.n
                        // (toward region_from). Equal to frame.n wherever the shading normal is
                        // the true surface normal (analytic and marched surfaces, flat meshes);
                        // it differs where shading is interpolated or perturbed (smooth meshes,
                        // later normal/bump maps). Read it for anything that depends on the
                        // surface's real orientation: which side of the surface a spawned ray
                        // starts on (ray_spawn), and an emitter's area → solid-angle conversion,
                        // which must match its sampler (mesh_light_pdf).
    int region_from;    // medium behind the boundary (-1 = ambient) — §4.2 classification
    int region_to;      // medium ahead of the boundary — emission keys on this (§6.2)
    int region_owner;   // whose surface this IS (§4.3) — material_of(region_owner) shades (§4.1)
    vec2 uv;            // surface coordinates: the shape's own chart (<type>_uv) when it declares
                        // one, interpolated vertex uvs on meshes, else the planar placeholder
                        // (x, z)·UV_PLANAR_SCALE. Read by scene_material_properties (checker and
                        // expression materials).
    int element;        // sub-element of the OWNING region that produced this hit (owner-
                        // approved contract edit, fable-instance-attributes): the region says
                        // WHOSE surface, element says WHICH PIECE of it. Instanced batch →
                        // placement index; every other backend → 0 today. Future tenants:
                        // per-triangle index (multi-material meshes), Stage B object refs.
                        // Reader: scene_material_properties' attribute rows. Every arm that
                        // fills a Hit fills this too (the fill-the-whole-Hit protocol).
    float eps;          // positional uncertainty of p, world units (owner-approved contract
                        // edit, impl-plan-epsilon-discipline): the arm that made the hit
                        // states how well it knows p — spawn_eps_fp(p) for analytic roots and
                        // triangle tests (fp-scale, coordinate-relative), MARCH_CLEARANCE for
                        // marched commits.
                        // ray_spawn's escape offset is the ONE reader. The dispatcher seeds
                        // the conservative default so a missed arm degrades, never garbage.
};

// Placeholder planar-uv chart scale — the ONE truth for every Hit.uv writer (the SDF
// marcher and the generated analytic arms) until a real per-primitive chart exists.
#define UV_PLANAR_SCALE 0.1

// Light flags (§6.1). LIGHT_DELTA: point/directional — not BSDF-hittable, excluded from BSDF-side MIS.
const uint LIGHT_DELTA = 1u;

// Light-selection query context (fable-light-bvh §3.2 v1.5 — pbrt's LightSampleContext
// transcribed as DESIGN): everything selection may know about the query point. Pinned
// fields; static technique files NEVER construct it directly — the generated
// constructors (light_query_surface/light_query_medium) are the policy site, and the
// MIS pmf replays the STORED query (PathState.prev_query), so sampler and pmf see
// byte-identical context by construction. n = 0 means "no orientation information"
// (medium events): selection falls back to the normal-free importance. Future context
// (spectral, curved frames) extends THIS struct + the constructors — the seams and
// techniques never churn again.
//
// two_sided is the receiver's SUPPORT claim (fable-rough-dielectric §3.3), the same
// sentence the material descriptor's \`support\` fact states: false = "my BSDF scatters
// nothing arriving from below n", which is what LICENSES the light tree's
// below-horizon cull; true = sphere support (rough glass), so the cull disarms and the
// importance shapes on |n·d| instead. Orthogonal to n = 0: a medium event has neither
// orientation nor sidedness.
struct LightQuery {
    Point p;
    Direction n;
    bool two_sided;
};

struct LightSample {
    Direction wi;         // toward the light, unit
    float distance;       // to the sampled point (MAX_DIST for the environment and directional lights)
    Spectrum radiance;    // incident radiance, WITHOUT visibility (delta lights fold 1/d² in)
    float pdf;            // total: selection × per-light, in solid-angle measure
    uint flags;
    int light_id;
};

// MaterialProperties is GENERATED per scene (§3.4): the union of fields declared by
// the models present (see generate/schema.ts) — emitted as the next block.
`,iu=`// Media struct family — included by core iff the program has media (commit D of the
// item-9 split: conditional INCLUSION replaced the HAS_MEDIA preprocessor gate).

// MediumProperties is GENERATED per scene (§3.4/§3.5): RTE extinction fields + the
// phase-model schemas (see generate/schema.ts) — emitted as the preceding block.

// The volumetric component's segment decision (fable-volumetric-component.md §2/§3) — the
// return of medium_sample. Mirrors the RTE's three segment terms: weight (attenuation of what
// lies beyond), scattered (inscattering event → transport recurses), radiance (source term —
// governed by the partition rule; the accumulate line is capability-gated and NO v1 strategy
// declares it, but every body MUST still assign the field).
struct MediumSample {
    bool     scattered;  // true: real scattering event at t
    bool     deflected;  // true: GRIN — the ray bent out of the region (fable-variable-ior);
                         // exit_p/exit_dir are the bent continuation. Every arm assigns it.
    float    t;          // event arc length (valid when scattered)
    Spectrum weight;     // throughput factor for WHICHEVER outcome (§2.1)
    Radiance radiance;   // inline source term (§3 partition rule) — the emission arms
                         // fill it (impl-plan-medium-emission); ZERO in non-emissive arms
    Point     exit_p;    // THE EVENT RAY's position: scatter event (valid iff scattered — every
                         // scattering arm fills it; a bent event is not recomputable from
                         // (origin, dir, t)) or the GRIN bent-exit handoff (valid iff deflected)
    Direction exit_dir;  // THE EVENT RAY's direction: incident unit direction at the scatter
                         // event, or the bent-exit unit direction (same validity as exit_p)
    float    eta_scale;  // RR-metric compensation for whatever η² compression the arm folded
                         // into \`weight\` (impl-plan-grin-interface: the GRIN arm's interior
                         // L/n² factor, mirroring the surface transmission site's bookkeeping).
                         // 1.0 in every non-deflecting arm. Every arm assigns it.
};
`,ru=`// interaction.glsl — the unified scattering-event contract (§3.1/§3.2).
// One InteractionSample serves surface BSDFs and (later) medium phase functions.
// Depends on: structs.glsl (Direction, Spectrum typedefs).

// Lobe / event flags. A flag earns its place only if transport branches on it.
const uint LOBE_REFLECTION   = 1u;   // wi on the same side of the surface as wo
const uint LOBE_TRANSMISSION = 2u;   // wi on the far side (drives medium update + offset sign)
const uint LOBE_DELTA        = 4u;   // pdf is a Dirac delta; the pdf field is 0
const uint LOBE_MEDIUM       = 8u;   // phase-function event, no surface (transport skips the cosine)
// dropped LOBE_NULL      -> compile-time is_null_interface(hit) predicate (arrives with media, §3.6)
// deferred LOBE_GLOSSY/DIFFUSE -> add when path regularization/guiding has a reader

struct InteractionSample {
    Direction wi;       // sampled next direction, world space
    Spectrum  weight;   // throughput factor: f·|cosθi|/pdf (surface); phase/pdf (medium)
    float     pdf;      // solid-angle pdf of the non-delta part; 0.0 for delta lobes
    uint      flags;
};
`,au=`// Math utilities
// Provides: PI, TWO_PI, MARCH_CLEARANCE, SHADOW_BACKOFF, fp_uncertainty(), build_basis(),
//           concentric_disk(), schlick_fresnel(),
//           dielectric_fresnel()

#define PI 3.14159265359
#define TWO_PI 6.28318530718
// MAX_DIST — the far clip: nothing beyond it is geometry, and the environment is found there
// (by missed BSDF rays AND by environment NEE — they must agree). An ABSOLUTE length, so it
// is a scene-scale truncation: geometry or an ambient medium extending past 1000 units is cut.
#define MAX_DIST 1000.0
#define EPS_INTERFACE 0.001   // §4.2 classification probe depth — 10× MARCH_EPSILON so a probe
                              // along the normal clears the marcher's stop-short residual

// ── Surface-proximity clearances (impl-plan-epsilon-discipline, Aug 2026) ──────────────
// The old single EPSILON (1e-3 — a marcher constant that J1–J5 inherited) is GONE; each
// job now derives its clearance from the provenance of the hit it protects. Analytic
// hits are fp-accurate and get fp_uncertainty(); marched and mesh hits keep the 1e-3
// magnitude under the names below. Couplings pinned by tests/components/epsilonCoupling.test.ts.

// MARCH_CLEARANCE — the marched tier's self-intersection clearance: 2× the marcher's
// acceptance cap (MARCH_EPSILON_MAX, march.glsl). Read by: marched hit fills (Hit.eps),
// the generated march's restart floor, and the dispatcher's conservative Hit.eps seed.
// NEVER shrink it toward fp scale: a 2·march_epsilon(t) offset sits at a ZERO-margin
// knife edge against the marcher's first acceptance test, and grazing escapes feed the
// 16× stall-commit (the Aug 12 six-agent audit). Lives here, not march.glsl: the
// dispatcher seed is emitted into every program, march code present or not.
#define MARCH_CLEARANCE 0.001

// SHADOW_BACKOFF — the far-end back-off of a shadow ray, keeping the LIGHT'S OWN
// surface from reading as an occluder. The shadow ray is aimed at the light point, so in
// exact arithmetic it meets the light's surface exactly there; the back-off covers the
// rounding error of the light point and of that intersection. Deliberately NOT
// fp-relative: the error is ANGLE-AMPLIFIED (a planar emitter's root error grows as
// ~δ/cosθ_l for a positional error δ, without bound as the arrival grazes, cosθ_l → 0).
// It is a fixed length, not derived: NEE does not see an occluder within 0.002 of the
// light point, which a BSDF ray would. For the environment and directional lights
// (distance MAX_DIST) it trims 0.002 off a 1000-unit far clip.
#define SHADOW_BACKOFF 0.002

// fp_uncertainty — positional error bound of a FLOATING-POINT-ACCURATE point (analytic
// roots, triangle tests, refined marches): coordinate-relative with a near-origin
// absolute floor. Constants transcribed from Wächter & Binder, "A Fast and Robust
// Method for Avoiding Self-Intersection", Ray Tracing Gems ch. 6 (int_scale = 256 ulps
// → 256·2⁻²³ relative; float_scale = 2⁻¹⁶ absolute; their origin() = 1/32 threshold is
// where the two branches cross, folded here into one max). Scalar-along-the-normal
// rather than their per-component integer offset: the escape is spelled through
// ambient_geodesic (the metric seam), and the legal window — hit error ~2e-7…2e-6
// below, optical significance ≳1e-4 above — leaves ≥2 orders of margin on both sides.
// Scale-free by construction, which is what dissolves the fixed-epsilon half of the
// Validator's transform.scale warning.
#define FP_UNCERTAINTY_REL 3.0517578125e-5   // 256 ulps: 256 × 2⁻²³
#define FP_UNCERTAINTY_ABS 1.52587890625e-5  // 2⁻¹⁶ — the near-origin floor
float fp_uncertainty(Point p) {
    return max(FP_UNCERTAINTY_ABS, FP_UNCERTAINTY_REL * max(abs(p.x), max(abs(p.y), abs(p.z))));
}

// Declared-EUCLIDEAN sampler helper (light samplers, phase ONBs — sites carrying the
// METRIC EXEMPTION). Deliberately distinct from ambient_frame(), the METRIC SEAM that
// builds shading frames and gets swapped per space: any construction/pivot works here
// because a sampler only needs SOME orthonormal completion, while ambient_frame's output
// is contract surface (Frame) that curved-space occupants replace wholesale.
void build_basis(vec3 n, out vec3 t, out vec3 b) {
    vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    t = normalize(cross(up, n));
    b = cross(n, t);
}

// Concentric (Shirley) map [0,1)² → unit disk — equal-area, low distortion (pbrt's
// SampleUniformDiskConcentric). Shared by the thin-lens aperture and the disk light.
vec2 concentric_disk(vec2 u) {
    vec2 o = 2.0 * u - 1.0;                 // to [-1,1]²
    if (o.x == 0.0 && o.y == 0.0) return vec2(0.0);
    float r, theta;
    if (abs(o.x) > abs(o.y)) { r = o.x; theta = (PI / 4.0) * (o.y / o.x); }
    else                     { r = o.y; theta = PI / 2.0 - (PI / 4.0) * (o.x / o.y); }
    return r * vec2(cos(theta), sin(theta));
}

// Schlick's Fresnel from normal-incidence reflectance — the house conductor vocabulary
// (f0 row shared by ggx + mirror). cos_theta is the caller's |cos| against its own
// half-vector/normal convention; must be in [0,1].
Spectrum schlick_fresnel(Spectrum f0, float cos_theta) {
    return f0 + (SPECTRUM_ONE - f0) * pow(1.0 - cos_theta, 5.0);
}

// EXACT (unpolarized) Fresnel reflectance at a dielectric interface — eta = n_i / n_t,
// cos_i measured against the interface normal on the INCIDENT side. Returns 1 under
// total internal reflection, which is why TIR is never a special case at the call site.
// Lives here rather than in dielectric.glsl (fable-rough-dielectric §4): it is the
// house's second Fresnel form, shared by every model that crosses an interface — smooth
// or rough — and a rough-glass-only program must link it without pulling in the smooth
// occupant. Named beside schlick_fresnel deliberately: the choice between them is a
// modelling decision (conductor approximation vs exact dielectric), not an accident.
float dielectric_fresnel(float cos_i, float eta) {
    float sin2_t = eta * eta * (1.0 - cos_i * cos_i);
    if (sin2_t >= 1.0) return 1.0;                    // total internal reflection
    float cos_t = sqrt(1.0 - sin2_t);
    float r_par  = (cos_i - eta * cos_t) / (cos_i + eta * cos_t);
    float r_perp = (eta * cos_i - cos_t) / (eta * cos_i + cos_t);
    return 0.5 * (r_par * r_par + r_perp * r_perp);
}
`,su=`// Spectrum helpers for media — included by core iff the program has media (commit D of
// the item-9 split: conditional INCLUSION replaced the HAS_MEDIA preprocessor gate).
Spectrum spectrum_exp(Spectrum s) { return exp(s); }   // Beer–Lambert per channel (§2.5: named, no ad-hoc exp(vec3))
`,ou=`// Microfacet distribution machinery — the FIXED stdlib every microfacet model is written
// against (fable-rough-dielectric §4). The MODEL is swappable (ggx conductor, rough
// dielectric, future sheen/layered/anisotropic occupants live behind the materials
// registry); the DISTRIBUTION is not — D, Smith G₁ and VNDF sampling are one truth here,
// so a program containing any one microfacet occupant links them exactly once and a
// rough-glass-only scene needs no conductor.
// Included when some present material model declares \`usesMicrofacet\` (the math_media
// pattern: conditional core, never wholesale).
// Provides: microfacet_D(), microfacet_G1(), microfacet_sample_vndf(),
//           microfacet_to_local(), microfacet_from_local().
// Depends on: PI, TWO_PI (math), Frame/Point/Direction (structs), ambient_dot.
//
// Convention (shared by every occupant): the local shading frame has n = +z, \`a\` is the
// GGX roughness parameter α = roughness² clamped ≥ 1e-3 host-side (the descriptors' D4
// derived row — the shader never recomputes it, and letting α → 0 produces fireflies,
// not a mirror: author true specular as a delta model).
// The TS twin in components/materials/ggx/ggx.test.ts is the tested ground truth for
// D/G1/sample — line-for-line transcription, change one change both (§11.3).

// Local shading frame, n = +z. Frame vectors are orthonormal in the ambient metric, so
// projection goes through ambient_dot (Euclidean unpacks to dot).
vec3 microfacet_to_local(Frame f, Point p, Direction v) {
    return vec3(ambient_dot(v, f.t, p), ambient_dot(v, f.b, p), ambient_dot(v, f.n, p));
}
Direction microfacet_from_local(Frame f, vec3 v) {
    return normalize(f.t * v.x + f.b * v.y + f.n * v.z);
}

float microfacet_D(vec3 h_local, float a) {          // Trowbridge–Reitz / GGX
    float t = h_local.z * h_local.z * (a * a - 1.0) + 1.0;
    return a * a / (PI * t * t);
}
float microfacet_G1(vec3 v_local, float a) {         // Smith, separable
    float c = abs(v_local.z);
    return 2.0 * c / (c + sqrt(a * a + (1.0 - a * a) * c * c));
}

// VNDF sampling (Heitz 2018) — sample the microfacet normal visible from wol, which must
// be in the UPPER hemisphere (callers canonicalize their side first). Returns the local
// half-vector m; the caller owns what to do with it (reflect, refract, or both).
vec3 microfacet_sample_vndf(vec3 wol, float a, vec2 u) {
    vec3 vh = normalize(vec3(a * wol.x, a * wol.y, wol.z));
    float lensq = vh.x * vh.x + vh.y * vh.y;
    vec3 T1 = lensq > 0.0 ? vec3(-vh.y, vh.x, 0.0) * inversesqrt(lensq) : vec3(1.0, 0.0, 0.0);
    vec3 T2 = cross(vh, T1);
    float rr = sqrt(u.x);
    float phi = TWO_PI * u.y;
    float t1 = rr * cos(phi);
    float t2 = rr * sin(phi);
    float s_ = 0.5 * (1.0 + vh.z);
    t2 = (1.0 - s_) * sqrt(max(0.0, 1.0 - t1 * t1)) + s_ * t2;
    vec3 nh = t1 * T1 + t2 * T2 + sqrt(max(0.0, 1.0 - t1 * t1 - t2 * t2)) * vh;
    return normalize(vec3(a * nh.x, a * nh.y, max(1e-6, nh.z)));
}
`,lu=`// Ray construction — see docs/trace-loop-contract.md.
// A Ray carries origin, unit direction and current wavelengths, with no search interval. Self-intersection
// escape is an ORIGIN OFFSET along the geodesic (ray_spawn), so a Ray's origin is already off the
// surface. Search bounds live elsewhere: nearest-hit uses hit.t; occlusion passes a maxDist argument.
// Provides: make_ray(), ray_spawn(). Depends on: Ray/Hit (structs), ambient_geodesic/ambient_dot.

Ray make_ray(Point origin, Direction dir, Wavelengths wl) {
    Ray r;
    r.origin    = origin;
    r.direction = dir;
    r.wl        = wl;
    return r;
}

// Spawn a scattered/shadow ray from a hit: origin escaped to wi's SIDE of the surface along the
// geodesic (robust at grazing, curved-correct). Transmission gets the far side for free.
// "Side" means the side of the TRUE surface, so the offset runs along the geometric normal
// hit.ng, not the shading normal. With an interpolated shading normal (a smooth mesh) a
// direction sampled around the shading normal can point below the true plane; offsetting it
// along the shading normal would put the origin on the outside, and the ray would cross back
// through its own triangle — a spurious hit that, on an emitter, counts its emission under
// MIS but not under NEE (witness mesh-light-smooth). Along ng the ray starts on the side it
// actually travels into. For surfaces whose shading normal is the true normal, ng = frame.n.
// The escape distance is the HIT'S OWN positional uncertainty (hit.eps): fp-scale for analytic
// roots and triangle tests, the marcher's clearance for marched commits. This offset is the ONE
// self-intersection mechanism for analytic and triangle hits (their floors are t > 0), so the
// fill must exceed the hit's true error with margin — the null-crossing loops' progress and
// the media shadow walker both ride on it.
Ray ray_spawn(Hit hit, Direction wi) {
    float side = ambient_dot(wi, hit.ng, hit.p) >= 0.0 ? 1.0 : -1.0;
    return make_ray(ambient_geodesic(hit.p, hit.ng * side, hit.eps), wi, hit.wl);
}
`;function cu(e){const t=Qa[e];if(t===void 0)throw new Error(`ambient space '${e}' has no occupant (Validator should have rejected it)`);return{origin:`components/ambient/${t.type}/${t.type}.glsl`,source:t.glsl}}function du(e){const t=rt[e.program.measurement.color],n=[{origin:`components/color/${t.id}/types.glsl`,source:t.typesGLSL},{origin:"glsl/core/structs.glsl",source:nu}],i=Wn(e.program.materials.models.map(a=>{const s=H[a];return s!==void 0?Ra(s):[]}));if(n.push({origin:"generated:material-properties",source:Ir("MaterialProperties",i)}),e.program.media.present){const a=e.program.media.models,s=Wn(a.map(l=>at[l]?.properties??[])),o=["Spectrum sigma_a;   // absorption","Spectrum sigma_s;   // scattering"];e.program.media.emission&&o.push("Spectrum emission;   // volume emission coefficient ε (W·sr⁻¹·m⁻³, dL/ds = ε)"),a.length>0&&o.push("int model;   // volume_scattering registry index (interaction_medium_* dispatch)"),n.push({origin:"generated:medium-properties",source:Ir("MediumProperties",s,o)}),n.push({origin:"glsl/core/structs_media.glsl",source:iu})}n.push({origin:"glsl/core/interaction.glsl",source:ru},{origin:"components/sampler/pcg4d/pcg4d.glsl",source:eu.pcg4d.glsl},{origin:"components/color/spectrum.glsl",source:tu},{origin:"glsl/core/math.glsl",source:au}),e.program.media.present&&n.push({origin:"glsl/core/math_media.glsl",source:su}),t.supportGLSL&&n.push({origin:`components/color/${t.id}/lookup.glsl`,source:t.supportGLSL}),t.wavelengthSamplers&&n.push({origin:`components/color/${t.id}/${e.program.estimator.wavelengths}.glsl`,source:t.wavelengthSamplers[e.program.estimator.wavelengths]});const r=Ya[e.program.measurement.sensor];n.push({origin:`components/sensor/${r.id}/${r.id}.glsl`,source:r.glsl},{origin:`components/color/${t.id}/${t.id}.glsl`,source:t.glsl},cu(e.program.measurement.ambient),{origin:"glsl/core/ray.glsl",source:lu});for(const a of e.program.spectrumKinds){const s=ha(a).glsl;s!==void 0&&n.push(s)}return e.program.materials.models.some(a=>H[a]?.usesMicrofacet===!0)&&n.push({origin:"glsl/core/microfacet.glsl",source:ou}),{...fe("core"),textures:t.textures??[],blocks:n,provides:[{name:"wavelengths_sample",signature:"WavelengthSample wavelengths_sample()",componentScoped:!0},{name:"color_to_pixel",signature:"vec3 color_to_pixel(vec2 film, Direction ray_dir, Radiance L, WavelengthSample camera_sample)",componentScoped:!0}],uniforms:[{name:"u_resetSalt",type:"int",parameterPath:"engine.resetSalt"}]}}const uu=`// accel/bvh/bvh.glsl — ray-walk support for BVH traversal (impl-plan-tlas; audit batch 3).
// The generic pieces every ray-query BVH walk needs, independent of leaf type — used by the
// mesh BLAS walk (intersection/mesh/mesh.glsl) AND the generated instance TLAS walk. Non-ray
// queries (a future light-BVH importance walk, majorant grids) write their own query GLSL next
// to their domain — build is shared, query is local. Provides: bvh_aabb_hit, BVH_STACK_DEPTH.
// Depends on: data_texel1d (glsl/core/data_texture.glsl, included before this file).

// GLSL traversal stack depth: BVH_STACK_DEPTH is ALWAYS emitted by the intersection
// feature (from bvh.ts's const, same needDataRail gate that includes this file) — no
// fallback here: we are writing a compiler, it emits the correct define or this file is
// absent (define-cleanup Aug 8; the old #ifndef was dead defensive code). The builder
// warns if a tree would exceed the depth.

// Node layout (a BVH node texture, 2 RGBA32F texels/node — impl-plan-mesh-bvh §3):
//   texel 2i = (min.xyz, A)   texel 2i+1 = (max.xyz, B)
//   A >= 0 → LEAF (count=A, offset=B);  A < 0 → INTERNAL (axis=-A-1, rightChild=B, left=i+1).

// Slab test (tavianator); returns whether the box interval meets [0, tmax].
// Takes the PRECOMPUTED inverse direction — callers hoist \`1.0 / rd\` once per walk
// (it was recomputed per node visit: three divides × every node, pure waste; the
// accel research batch, Aug 9 2026). The far plane is padded by ~2 ulps (Ize 2013,
// "Robust BVH Ray Traversal" §3): fp32 slab arithmetic can shrink the interval so
// that tf < tn by an ulp on a true hit (grazing the box edge / finely tessellated
// geometry) — the multiply guarantees the interval survives rounding. Conservative
// only: a spurious accept costs one extra leaf test; a spurious REJECT loses
// geometry. BVH_TFAR_PAD is emitted from bvh.ts's const (one source — the cwbvh
// walk's quantized slab test and the TS reference walk read the same number).
bool bvh_aabb_hit(vec3 bmin, vec3 bmax, vec3 ro, vec3 inv, float tmax) {
    vec3 t0 = (bmin - ro) * inv;
    vec3 t1 = (bmax - ro) * inv;
    vec3 tsm = min(t0, t1), tbg = max(t0, t1);
    float tn = max(max(tsm.x, tsm.y), tsm.z);
    float tf = min(min(tbg.x, tbg.y), tbg.z) * BVH_TFAR_PAD;
    float tenter = max(tn, 0.0);
    return tf >= tenter && tenter < tmax;
}

// The RANGE form — the entry/exit-distance consumer the bool form's old comment
// reserved (impl-plan-sdf-accel T1): same slab arithmetic, same pad, plus the box
// interval clamped to [0, ∞) at entry. The \`LEAF_SDF\` arm marches WITHIN
// [enter, exit] (leaf-size-1 scene TLAS ⇒ the node box IS the object box —
// fable-sdf-accel §2.1); \`exit\` carries the pad so the interval survives fp32
// rounding exactly like the bool test's far plane.
bool bvh_aabb_hit_range(vec3 bmin, vec3 bmax, vec3 ro, vec3 inv, float tmax, out float t_enter, out float t_exit) {
    vec3 t0 = (bmin - ro) * inv;
    vec3 t1 = (bmax - ro) * inv;
    vec3 tsm = min(t0, t1), tbg = max(t0, t1);
    float tn = max(max(tsm.x, tsm.y), tsm.z);
    float tf = min(min(tbg.x, tbg.y), tbg.z) * BVH_TFAR_PAD;
    t_enter = max(tn, 0.0);
    t_exit = tf;
    return tf >= t_enter && t_enter < tmax;
}

// Point-in-box (impl-plan-sdf-as-shape T6) — the POINT-QUERY counterpart of the slab
// test, for walks that classify a point rather than trace a ray (scene_region_at's
// containment descent). No pad: a point exactly on a box wall may be claimed by either
// side, and the object's own signed distance decides afterwards.
bool bvh_aabb_contains(vec3 bmin, vec3 bmax, vec3 p) {
    return all(greaterThanEqual(p, bmin)) && all(lessThanEqual(p, bmax));
}
`,hu=`// accel/cwbvh/cwbvh.glsl — scalar helpers for the compressed wide BVH walk
// (fable-accel-cwbvh §5 — the GLSL ES 3.00 strength reductions of the paper's PTX
// intrinsics; the TS blueprint is cwbvh.ts cwbvhNearestRef, pinned by the round-trip
// vitest). Included iff a cwbvh traversal occupant is selected (exact linkage).

// popcount over ≤ 8 bits (no bitCount in ES 3.00) — SWAR reduction.
uint cwbvh_popc8(uint v) {
    v = v - ((v >> 1) & 0x55u);
    v = (v & 0x33u) + ((v >> 2) & 0x33u);
    return (v + (v >> 4)) & 0x0Fu;
}

// find-MSB via the float exponent (no findMSB in ES 3.00) — exact for v < 2^24,
// which covers both fields it serves: the 8-bit child-hits mask and the ≤24-bit
// leaf-item mask (the node's meta encoding caps offset+count at 24).
int cwbvh_findMSB24(uint v) {
    return int(floatBitsToUint(float(v)) >> 23) - 127;
}
`,fi=["vertices","normals","uvs","indices","nodes","records"],ds="nodesq",us=`data_${ds}`,mu=`u_data_${ds}`;function pu(e){return`data_${e}`}const fu=`// Triangle-mesh engine — the intersection family's second occupant (impl-plan-meshes).
// Provides: mesh_nearest_local/mesh_any_local (the shared LEAF over the triangle soup) +
//           mesh_nearest_bvh/mesh_any_bvh (the BLAS walk). Depends on data_texel1d
//           (glsl/core/data_texture.glsl) + bvh_aabb_hit/BVH_STACK_DEPTH (accel/bvh/bvh.glsl),
//           both included before it. The generated per-mesh wrappers (features/intersection.ts)
//           conjugate the world ray into the mesh's LOCAL frame, call these, and assemble
//           the world-space Hit — so this file is placement-agnostic.
// Depends on: DATA_TEX_WIDTH (the rail width, emitted), the data-texture layout the packer
//             (mesh.ts) produces — ALL FOUR are RGBA32F (vertex indices ≤ 16M are exact in
//             f32, so the index texture stays float and needs no usampler2D): position
//             (xyz/vertex), index (ijk/tri, read as float→uint), normal (xyz/vertex),
//             uv (xy/vertex). All four ALWAYS present (the packer fills geometric-safe
//             defaults) so the leaf takes fixed sampler args.
//
// v0 is BRUTE FORCE: mesh_nearest_local scans [0, triCount). The BVH upgrade (v1) wraps a
// node walk around the SAME leaf triangle test — only the scanned ranges change.
//
// Local ray convention (ray-into-local, t-preserving): the wrapper passes ro/rd = the world
// ray mapped by the INVERSE similarity WITHOUT re-normalizing rd, so the local parameter t
// equals the world t (p_world = ambient_geodesic(world_o, world_d, t)). See the derivation in
// impl-plan-meshes §6. Normals come back in LOCAL space; the wrapper rotates them to world.

// This file owns the TRIANGLE leaf + the mesh BLAS walk; addressing (data_texel1d) and
// generic walk support (bvh_aabb_hit) come from the rail/accel files included before it.

// Self-intersection: triangle hits search strictly ahead (t > 0), exactly like the analytic
// primitives. Escape is entirely ray_spawn's job: it offsets a new ray by Hit.eps (the
// fp-relative spawn_eps_fp margin — a triangle test is floating-point accurate) along the
// GEOMETRIC normal Hit.ng, to the side the ray travels into, so the triangle it left lies
// behind it. Do not add a world-space floor here: any fixed t_min skips a sliver of medium on
// entry and refuses shallow exits, which reads as a measurable loss in dense media (witness
// mesh-slab-albedo, σ_t = 20) and breaks scale invariance (witness mesh-scale-twin).
//
// RAIL v2 ADDRESSING (fable-data-rail): ALL meshes share one channel per role; every
// query takes baked base offsets — vbase (vertex texels: vertices/normals/uvs), tbase
// (triangle texels: indices), nbase (node texels: nodes). Ids STORED in texels stay
// mesh-LOCAL; only the fetches add the bases.

// Möller–Trumbore (transcribed from three-mesh-bvh bvh_ray_functions), returning barycentrics
// (in A,B,C order) + the geometric normal + the hit's signed side. Local space.
bool mesh_tri_test(vec3 ro, vec3 rd, vec3 a, vec3 b, vec3 c,
                   out vec3 bary, out vec3 gnorm, out float t) {
    vec3 e1 = b - a;
    vec3 e2 = c - a;
    gnorm = cross(e1, e2);
    float det = -dot(rd, gnorm);
    // Reject degenerate/parallel; both faces are hittable (side handled by the dispatcher).
    if (abs(det) < 1e-12) return false;
    float invdet = 1.0 / det;
    vec3 ao = ro - a;
    vec3 dao = cross(ao, rd);
    float u = dot(e2, dao) * invdet;
    float v = -dot(e1, dao) * invdet;
    t = dot(ao, gnorm) * invdet;
    float w = 1.0 - u - v;
    bary = vec3(w, u, v);   // A, B, C
    const float E = 1e-6;   // small tolerance so shared edges do not leak
    return u >= -E && v >= -E && w >= -E;
}

// Fetch a vertex position / normal / uv by vertex index.
vec3 mesh_pos(sampler2D posTex, uint vi)  { return texelFetch(posTex, data_texel1d(vi), 0).xyz; }
vec3 mesh_nrm(sampler2D nrmTex, uint vi)  { return texelFetch(nrmTex, data_texel1d(vi), 0).xyz; }
vec2 mesh_uv (sampler2D uvTex,  uint vi)  { return texelFetch(uvTex,  data_texel1d(vi), 0).xy;  }

// Fetch triangle i's index triple + vertex positions — THE one leaf prologue (the walk
// consolidation, Aug 10 2026: this 4-line fetch existed in four copies; the containment
// walks' inline leaves had begun to drift from the ray leaves).
uvec3 mesh_tri_fetch(sampler2D posTex, sampler2D idxTex, uint vbase, uint tbase, uint i, out vec3 a, out vec3 b, out vec3 c) {
    uvec3 tri = uvec3(texelFetch(idxTex, data_texel1d(tbase + i), 0).xyz);
    a = mesh_pos(posTex, vbase + tri.x);
    b = mesh_pos(posTex, vbase + tri.y);
    c = mesh_pos(posTex, vbase + tri.z);
    return tri;
}

// ── The shared triangle LEAF ─────────────────────────────────────────────────────────────
// Both traversals (brute force AND the BVH) run these over a range [offset, offset+count) of the
// index texture — ONE triangle test, so the two engines can never drift (impl-plan-mesh-bvh §4).

// Nearest triangle in [offset, offset+count), bounded by tmax. On a closer hit: updates tmax +
// the LOCAL shading normal nLocal (smooth when useSmooth, else flat geometric) + the LOCAL
// geometric normal gLocal (the triangle's winding normal, unnormalized) + interpolated uv + found.
void mesh_test_range(
    sampler2D posTex, sampler2D idxTex, sampler2D nrmTex, sampler2D uvTex,
    uint vbase, uint tbase,
    uint offset, uint count, bool useSmooth, vec3 ro, vec3 rd,
    inout float tmax, inout vec3 nLocal, inout vec3 gLocal, inout vec2 uvOut, inout bool found
) {
    for (uint i = offset; i < offset + count; i++) {
        vec3 a, b, c;
        uvec3 tri = mesh_tri_fetch(posTex, idxTex, vbase, tbase, i, a, b, c);
        vec3 bary, gnorm; float t;
        if (mesh_tri_test(ro, rd, a, b, c, bary, gnorm, t) && t > 0.0 && t < tmax) {
            tmax = t;
            found = true;
            nLocal = useSmooth
                ? bary.x * mesh_nrm(nrmTex, vbase + tri.x) + bary.y * mesh_nrm(nrmTex, vbase + tri.y) + bary.z * mesh_nrm(nrmTex, vbase + tri.z)
                : gnorm;
            // Shading-normal consistency (the Veach problem): near a silhouette the interpolated
            // smooth normal can face the OPPOSITE side of the ray from the geometry. The
            // dispatcher decides the side from the geometric normal and then flips the shading
            // frame and ng together so both face region_from; that only works if they start on
            // the same ray-side, or the shaded side is wrong and the facet renders black. So
            // orient the shading normal to the geometric normal's ray-side. No-op for flat
            // (nLocal == gnorm). With normal maps this rule becomes a general one (one place,
            // any surface) — part of that design.
            if (dot(rd, nLocal) * dot(rd, gnorm) < 0.0) nLocal = -nLocal;
            gLocal = gnorm;
            uvOut = bary.x * mesh_uv(uvTex, vbase + tri.x) + bary.y * mesh_uv(uvTex, vbase + tri.y) + bary.z * mesh_uv(uvTex, vbase + tri.z);
        }
    }
}

// Any-hit occlusion in [offset, offset+count): first triangle strictly before maxDist blocks.
bool mesh_any_range(sampler2D posTex, sampler2D idxTex, uint vbase, uint tbase, uint offset, uint count, vec3 ro, vec3 rd, float maxDist) {
    for (uint i = offset; i < offset + count; i++) {
        vec3 a, b, c;
        mesh_tri_fetch(posTex, idxTex, vbase, tbase, i, a, b, c);
        vec3 bary, gnorm; float t;
        if (mesh_tri_test(ro, rd, a, b, c, bary, gnorm, t) && t > 0.0 && t < maxDist) return true;
    }
    return false;
}

// Side-of-nearest in [offset, offset+count) along the fixed containment probe ray: tracks the
// geometric side (dot(dir, gnorm)) of the running-nearest hit. t > 0.0: the probe point is
// already EPS_INTERFACE off any surface by the caller's discipline; skipping near hits would
// misclassify probes standing just inside a face.
void mesh_side_range(sampler2D posTex, sampler2D idxTex, uint vbase, uint tbase, uint offset, uint count, vec3 p, vec3 dir, inout float tmax, inout float sideDot) {
    for (uint i = offset; i < offset + count; i++) {
        vec3 a, b, c;
        mesh_tri_fetch(posTex, idxTex, vbase, tbase, i, a, b, c);
        vec3 bary, gnorm; float t;
        if (mesh_tri_test(p, dir, a, b, c, bary, gnorm, t) && t > 0.0 && t < tmax) {
            tmax = t;
            sideDot = dot(dir, gnorm);
        }
    }
}

// ── Brute force: the whole soup as one range (v0) ────────────────────────────────────────────
bool mesh_nearest_local(
    sampler2D posTex, sampler2D idxTex, sampler2D nrmTex, sampler2D uvTex,
    uint vbase, uint tbase,
    uint triCount, bool useSmooth, vec3 ro, vec3 rd,
    inout float tmax, out vec3 nLocal, out vec3 gLocal, out vec2 uvOut
) {
    bool found = false; vec3 nl = vec3(0.0); vec3 gl = vec3(0.0); vec2 uo = vec2(0.0);
    mesh_test_range(posTex, idxTex, nrmTex, uvTex, vbase, tbase, 0u, triCount, useSmooth, ro, rd, tmax, nl, gl, uo, found);
    nLocal = nl; gLocal = gl; uvOut = uo; return found;
}

bool mesh_any_local(sampler2D posTex, sampler2D idxTex, uint vbase, uint tbase, uint triCount, vec3 ro, vec3 rd, float maxDist) {
    return mesh_any_range(posTex, idxTex, vbase, tbase, 0u, triCount, ro, rd, maxDist);
}

// ── BVH: a fixed-stack DFS around the shared leaf (v1). data_texel1d/bvh_aabb_hit/BVH_STACK_DEPTH
//    come from the included rail/accel files. Node layout: 2 RGBA32F texels/node (min.xyz+A, max.xyz+B);
//    A >= 0 → LEAF (count=A, offset=B);  A < 0 → INTERNAL (axis=-A-1, rightChild=B, left=i+1). ──

bool mesh_nearest_bvh(
    sampler2D posTex, sampler2D idxTex, sampler2D nrmTex, sampler2D uvTex, sampler2D bvhTex,
    uint vbase, uint tbase, uint nbase,
    bool useSmooth, vec3 ro, vec3 rd,
    inout float tmax, out vec3 nLocal, out vec3 gLocal, out vec2 uvOut
) {
    bool found = false; vec3 nl = vec3(0.0); vec3 gl = vec3(0.0); vec2 uo = vec2(0.0);
    vec3 inv = 1.0 / rd;                           // hoisted — the slab test takes it
    int stack[BVH_STACK_DEPTH];
    int ptr = 0;
    stack[0] = 0;                                  // root
    while (ptr >= 0) {
        int ni = stack[ptr]; ptr--;
        vec4 n0 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2)), 0);
        vec4 n1 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2 + 1)), 0);
        if (!bvh_aabb_hit(n0.xyz, n1.xyz, ro, inv, tmax)) continue;   // prune by running nearest
        if (n0.w >= 0.0) {
            mesh_test_range(posTex, idxTex, nrmTex, uvTex, vbase, tbase, uint(n1.w), uint(n0.w), useSmooth, ro, rd, tmax, nl, gl, uo, found);
        } else {
            int axis = int(-n0.w - 1.0);
            int L = ni + 1, R = int(n1.w);
            bool nearFirst = rd[axis] >= 0.0;      // visit the near child first (tighter tmax sooner)
            if (ptr + 2 < BVH_STACK_DEPTH) {       // push far, then near (near popped first)
                stack[++ptr] = nearFirst ? R : L;
                stack[++ptr] = nearFirst ? L : R;
            }
        }
    }
    nLocal = nl; gLocal = gl; uvOut = uo; return found;
}

// ── Containment point queries (fable-mesh-containment) — LOCAL space, closed meshes only. ──

// Direction for the first-hit-facing inside test: FIXED and slightly irrational, so a ray
// through a vertex/edge is an authoring coincidence, not a per-frame flicker.
const vec3 MESH_INSIDE_DIR = vec3(0.5320544, 0.7396997, 0.4114743);

// First-hit facing (amended §1): from local p, the NEAREST triangle along the fixed ray is a
// back-face iff p is inside — valid because the Validator PROVED watertightness + consistent
// winding. A standard tmax-pruned nearest walk tracking only the geometric side of the
// nearest hit (dot(dir, gnorm) > 0 = exit face = inside). No hit anywhere → outside.
bool mesh_inside_bvh(sampler2D posTex, sampler2D idxTex, sampler2D bvhTex, uint vbase, uint tbase, uint nbase, vec3 p) {
    float tmax = 1.0e20;
    float sideDot = 0.0;   // dot(dir, gnorm) at the running-nearest hit; 0 = no hit yet
    vec3 inv = 1.0 / MESH_INSIDE_DIR;
    int stack[BVH_STACK_DEPTH];
    int ptr = 0;
    stack[0] = 0;
    while (ptr >= 0) {
        int ni = stack[ptr]; ptr--;
        vec4 n0 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2)), 0);
        vec4 n1 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2 + 1)), 0);
        if (!bvh_aabb_hit(n0.xyz, n1.xyz, p, inv, tmax)) continue;
        if (n0.w >= 0.0) {
            mesh_side_range(posTex, idxTex, vbase, tbase, uint(n1.w), uint(n0.w), p, MESH_INSIDE_DIR, tmax, sideDot);
        } else {
            int axis = int(-n0.w - 1.0);
            int L = ni + 1, R = int(n1.w);
            bool nearFirst = MESH_INSIDE_DIR[axis] >= 0.0;
            if (ptr + 2 < BVH_STACK_DEPTH) {
                stack[++ptr] = nearFirst ? R : L;
                stack[++ptr] = nearFirst ? L : R;
            }
        }
    }
    return sideDot > 0.0;   // exit face first ⇒ inside
}

// Squared distance from p to an AABB (0 inside) — the branch-and-bound prune bound.
float mesh_box_dist2(vec3 bmin, vec3 bmax, vec3 p) {
    vec3 d = max(max(bmin - p, vec3(0.0)), p - bmax);
    return dot(d, d);
}

// Closest point on triangle abc to p (Ericson, Real-Time Collision Detection §5.1.5),
// returned as squared distance.
float mesh_point_tri_dist2(vec3 p, vec3 a, vec3 b, vec3 c) {
    vec3 ab = b - a, ac = c - a, ap = p - a;
    float d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0.0 && d2 <= 0.0) { vec3 q = p - a; return dot(q, q); }
    vec3 bp = p - b;
    float d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0.0 && d4 <= d3) { vec3 q = p - b; return dot(q, q); }
    float vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) { vec3 q = ap - ab * (d1 / (d1 - d3)); return dot(q, q); }
    vec3 cp = p - c;
    float d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0.0 && d5 <= d6) { vec3 q = p - c; return dot(q, q); }
    float vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) { vec3 q = ap - ac * (d2 / (d2 - d6)); return dot(q, q); }
    float va = d3 * d6 - d5 * d4;
    if (va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0) {
        vec3 q = bp - (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
        return dot(q, q);
    }
    float denom = 1.0 / (va + vb + vc);
    vec3 closest = a + ab * (vb * denom) + ac * (vc * denom);
    vec3 q = p - closest;
    return dot(q, q);
}

// Branch-and-bound closest-triangle distance: stack DFS, near child first by box distance,
// pruning nodes farther than the running best. Runs ONLY for points proven inside (the lazy
// split) — it supplies the |d| that innermost-wins ranks nested containers by.
float mesh_closest_bvh(sampler2D posTex, sampler2D idxTex, sampler2D bvhTex, uint vbase, uint tbase, uint nbase, vec3 p) {
    float best2 = 1.0e30;
    int stack[BVH_STACK_DEPTH];
    int ptr = 0;
    stack[0] = 0;
    while (ptr >= 0) {
        int ni = stack[ptr]; ptr--;
        vec4 n0 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2)), 0);
        vec4 n1 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2 + 1)), 0);
        if (mesh_box_dist2(n0.xyz, n1.xyz, p) >= best2) continue;
        if (n0.w >= 0.0) {
            uint off = uint(n1.w), cnt = uint(n0.w);
            for (uint i = off; i < off + cnt; i++) {
                vec3 a, b, c;
                mesh_tri_fetch(posTex, idxTex, vbase, tbase, i, a, b, c);
                best2 = min(best2, mesh_point_tri_dist2(p, a, b, c));
            }
        } else {
            int L = ni + 1, R = int(n1.w);
            // Push far child first so the near one is popped (and shrinks best2) first.
            vec4 l0 = texelFetch(bvhTex, data_texel1d(nbase + uint(L * 2)), 0);
            vec4 l1 = texelFetch(bvhTex, data_texel1d(nbase + uint(L * 2 + 1)), 0);
            vec4 r0 = texelFetch(bvhTex, data_texel1d(nbase + uint(R * 2)), 0);
            vec4 r1 = texelFetch(bvhTex, data_texel1d(nbase + uint(R * 2 + 1)), 0);
            bool leftNear = mesh_box_dist2(l0.xyz, l1.xyz, p) <= mesh_box_dist2(r0.xyz, r1.xyz, p);
            if (ptr + 2 < BVH_STACK_DEPTH) {
                stack[++ptr] = leftNear ? R : L;
                stack[++ptr] = leftNear ? L : R;
            }
        }
    }
    return sqrt(best2);
}

bool mesh_any_bvh(sampler2D posTex, sampler2D idxTex, sampler2D bvhTex, uint vbase, uint tbase, uint nbase, vec3 ro, vec3 rd, float maxDist) {
    vec3 inv = 1.0 / rd;
    int stack[BVH_STACK_DEPTH];
    int ptr = 0;
    stack[0] = 0;
    while (ptr >= 0) {
        int ni = stack[ptr]; ptr--;
        vec4 n0 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2)), 0);
        vec4 n1 = texelFetch(bvhTex, data_texel1d(nbase + uint(ni * 2 + 1)), 0);
        if (!bvh_aabb_hit(n0.xyz, n1.xyz, ro, inv, maxDist)) continue;
        if (n0.w >= 0.0) {
            if (mesh_any_range(posTex, idxTex, vbase, tbase, uint(n1.w), uint(n0.w), ro, rd, maxDist)) return true;
        } else if (ptr + 2 < BVH_STACK_DEPTH) {
            // DELIBERATE deviation from the nearest walk: any-hit terminates on the FIRST
            // blocker, so near-first ordering buys nothing — the axis decode is skipped
            // and children push unordered (declared, not drift — Aug 10 2026).
            stack[++ptr] = ni + 1;
            stack[++ptr] = int(n1.w);
        }
    }
    return false;
}
`,gt=(Ze-1)*4;function hs(e){return[...e.params.map(t=>({width:t.shape==="vec3"?3:1})),...(e.derivedFields??[]).map(t=>({width:t.shape==="vec3"?3:1}))]}function gu(e,t){const n=[];for(const i of e.params){const r=t[i.name];Array.isArray(r)?n.push(r[0],r[1],r[2]):n.push(r)}for(const i of e.derivedCtorFields?.(t)??[])Array.isArray(i)?n.push(i[0],i[1],i[2]):n.push(i);if(n.length>gt)throw new Error(`recordPack: primitive '${e.type}' needs ${n.length} payload floats > ${gt} — raise ANALYTIC_RECORD_TEXELS deliberately (fable-object-tables §3)`);for(;n.length<gt;)n.push(0);return n}function ms(e){const t=hs(e).reduce((n,i)=>n+i.width,0);return 1+Math.ceil(t/4)}function vu(e,t,n,i){const r=[];for(const a of e.params){const s=t[a.name];Array.isArray(s)?r.push(s[0],s[1],s[2]):r.push(s)}for(const a of e.derivedCtorFields?.(t)??[])Array.isArray(a)?r.push(a[0],a[1],a[2]):r.push(a);for(;r.length%4!==0;)r.push(0);if(r.push(n[0],n[1],n[2],n[3],i[0],i[1],i[2],i[3]),r.length>gt)throw new Error(`sdfRecordPack: primitive '${e.type}' needs ${r.length} payload floats (params + aligned rigid tail) > ${gt} — raise ANALYTIC_RECORD_TEXELS deliberately`);for(;r.length<gt;)r.push(0);return r}function _u(e){const t=hs(e),n=t.reduce((l,u)=>l+u.width,0);if(n>gt)throw new Error(`record reader: primitive '${e.type}' exceeds the record stride`);const i=Math.ceil(n/4),r=l=>`t${l>>2}.${"xyzw"[l&3]}`,a=[`${ce(e)} ${e.type}_from_record(sampler2D rec, uint base) {`];for(let l=0;l<i;l++)a.push(`    vec4 t${l} = texelFetch(rec, data_texel1d(base + ${l+1}u), 0);`);let s=0;const o=[];for(const l of t)l.width===3?(o.push(`vec3(${r(s)}, ${r(s+1)}, ${r(s+2)})`),s+=3):(o.push(r(s)),s+=1);return a.push(`    return ${ce(e)}(${o.join(", ")});`),a.push("}"),a.join(`
`)}const bu=`// core/placement.glsl — the driven-placement contract (fable-transforms §6.1).
//
// A live (uniform-driven) placement arrives as TWO vec4s, host-precomposed in fp64:
//   q  = the INVERSE rotation quaternion (world→local)
//   ts = (t_rigid.xyz, s) where t_rigid = −Rᵀ·t and s is the FORWARD scale
//
// The contract is four operations, never a matrix. The load-bearing subtlety: queries
// run in the RIGID frame (rotation+translation only — an isometry of world space), and
// the similarity-closed primitive PARAMETERS absorb s in-shader (s·center, s·radius,
// s·halfSize, s·offset). Consequences, all exact:
//   - distances and ray-t are WORLD values (no rescaling, no reciprocal anywhere);
//   - every proximity guard inside the primitives stays world-correct under driven scale;
//   - SDF marching sees an exact world-distance field.
// Directions stay unit through placement_dir, so intersector assumptions hold; normals
// return via the free forward rotation (quaternion conjugation is a sign flip).
// Included only when the program has driven placements (exact linkage).

// Rotate v by unit quaternion q: v + 2·q.xyz × (q.xyz × v + q.w·v).
vec3 placement_qrot(vec4 q, vec3 v) {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

// World → the placement's RIGID frame (isometric to world; scale stays on params).
vec3 placement_rigid(vec4 q, vec4 ts, vec3 p) {
    return placement_qrot(q, p) + ts.xyz;
}

// World → rigid-frame direction. Pure rotation: unit in, unit out.
vec3 placement_dir(vec4 q, vec3 d) {
    return placement_qrot(q, d);
}

// Rigid-frame normal → world (the forward rotation; conjugation is free).
vec3 placement_normal(vec4 q, vec3 n) {
    return placement_qrot(vec4(-q.xyz, q.w), n);
}

// The forward scale s — multiplies similarity-closed primitive parameters in-shader.
float placement_scale(vec4 ts) {
    return ts.w;
}
`,yu=`// Marching tolerances — the shared vocabulary of the GENERATED marching boilerplate
// (fable-sdf-contract §4: \`<type>_sdf_intersect\`/\`<type>_sdf_normal\` are emitted per
// marched type by geometry/index.ts, and are the only consumers). Included exactly
// when a program marches something. These are numeric knobs, not structural gates:
// the compiler never overrides them; MAX_MARCH_STEPS is the DEFAULT step budget a
// descriptor \`stepBudget\` overrides per shape.
//
// Lives in core/ beside EPS_INTERFACE/MARCH_CLEARANCE because it is the same family of fact:
// EPS_INTERFACE's "10× MARCH_EPSILON" comment in math.glsl has always referred to this
// number, and the two must be read together.

#define MAX_MARCH_STEPS 512
#define MARCH_EPSILON 0.0001
#define NORMAL_EPSILON 0.001

// Acceptance threshold grows with travel distance (pixel-footprint scaling: a fixed 1e-4 at
// t = 40 resolves geometry far below one pixel and just burns steps) but stays CAPPED at half
// of EPS_INTERFACE, so the §4.2 classification probes always clear the accepted residual.
#define MARCH_EPSILON_MAX 0.0005
float march_epsilon(float t) { return min(MARCH_EPSILON_MAX, MARCH_EPSILON * (1.0 + t)); }
`,wu=`// glsl/core/data_texture.glsl — data-texture addressing (the rail's GLSL half).
// Included whenever a program reads data textures (mesh geometry, instance placements,
// BVH nodes). DATA_TEX_WIDTH is emitted by the compiler from components/data_textures.ts
// — the ONE width both the app's packers and this addressing share.

// Linear texel index → 2D coordinate (data textures are row-major at the fixed width).
ivec2 data_texel1d(uint i) {
    return ivec2(int(i % uint(DATA_TEX_WIDTH)), int(i / uint(DATA_TEX_WIDTH)));
}
`;function xu(e){const{primitive:t,mesh:n,instanced:i}=e.program.intersection.classes;if(!t&&!n&&!i)return fe("intersection");const r=e.program.intersection.objectDispatch==="table"&&e.sceneTable!==void 0,a=r?e.sceneTable:void 0,s=r&&(a?.sdfRecords.length??0)>0,o=e.program.estimator.lighting?.selection==="bvh"&&e.lights.length>0&&e.lightTree!==void 0,l=n||i||r||o,u=n||e.instanceBatches.some(k=>k.prototype.backend==="mesh"),c=Eu(e.objects,e.meshes,e.instanceBatches),d=[],h={},m=[],p=[...e.objects.map(k=>k.placement).filter(k=>k!==void 0&&je(k)),...e.meshes.map(k=>k.placement).filter(je)],g=e.objects.some(k=>k.intersect==="closed-form"&&k.placement!==void 0),x=[],v={};if(e.program.intersection.drivenPlacement||i||g||s){d.push({origin:"glsl/core/placement.glsl",source:bu});for(const k of p)x.push(...k.uniforms),Object.assign(v,k.parameters)}const b=new Set([...e.objects.map(k=>k.type),...e.instanceBatches.flatMap(k=>k.prototype.backend==="primitive"?[k.prototype.shapeType]:[])]),y=new Set([...e.objects.filter(k=>k.intersect==="march").map(k=>k.type),...e.instanceBatches.flatMap(k=>k.prototype.backend==="primitive"&&k.prototype.intersect==="march"?[k.prototype.shapeType]:[])]),w=new Set([...e.objects.filter(k=>k.intersect==="march"&&!(r&&k.tabled===!0)).map(k=>k.type),...e.instanceBatches.flatMap(k=>k.prototype.backend==="primitive"&&k.prototype.intersect==="march"?[k.prototype.shapeType]:[])]);for(let k=!0;k;){k=!1;for(const X of[...w]){const K=se[X]?.marchBound;K===void 0||K==="self"||K==="unbounded"||(b.has(K.type)||(b.add(K.type),k=!0),w.has(K.type)||(w.add(K.type),k=!0))}}const E=Object.values(se).filter(k=>b.has(k.type));y.size>0&&d.push({origin:"glsl/core/march.glsl",source:yu}),E.length>0&&d.push({origin:"generated:primitive-structs",source:["// Generated primitive structs (rows are the single source — A1)",...E.map(k=>ls(ce(k),[...k.params,...k.derivedFields??[]]))].join(`
`)});for(const k of E)d.push({origin:`components/geometry/${k.type}/${k.type}.glsl`,source:k.glsl});const $=k=>k.local===!0&&new RegExp(`vec3\\s+${k.type}_sdf_normal\\b`).test(k.glsl);y.size>0&&d.push({origin:"generated:sdf-march",source:["// Generated marching intersects + gradient normals (fable-sdf-contract §4)",...E.filter(k=>y.has(k.type)).flatMap(k=>$(k)?[pr(k)]:[pr(k),el(k)])].join(`
`)});const P=Tu(e.objects,c);P!==null&&d.push({origin:"generated:named-shapes",source:P}),(e.objects.some(k=>k.intersect==="closed-form")||e.instanceBatches.some(k=>k.prototype.backend==="primitive"&&k.prototype.intersect!=="march"||k.prototype.backend==="mesh")||e.meshes.length>0||a!==void 0&&a.kinds.length>0)&&d.push({origin:"generated:spawn-eps",source:["// Spawn margin of a floating-point-accurate hit — an analytic root or a triangle test:","// its position error is a few ulps of its coordinates, so the margin is fp-relative.","float spawn_eps_fp(Point p) { return fp_uncertainty(p); }"].join(`
`)});const z=e.program.materials.materialsReadUv,F=e.program.intersection.anyQuery,V=r?e.objects.filter(k=>k.tabled!==!0):e.objects,W=r&&a!==void 0&&e.sceneTable!==void 0?e.sceneTable.sdfRecords.map((k,X)=>({region:k.region,type:k.type,rbase:e.sceneTable.slot.analyticBase+(e.sceneTable.analyticCount+X)*Ze})):[],A=V.filter(k=>k.intersect==="march");(A.length>0||W.length>0)&&d.push({origin:"generated:sdf-fields",source:Ru(A,W,c)}),V.length>0&&d.push({origin:"generated:primitive-dispatch",source:$u(V,F,c,z)}),l&&(h.DATA_TEX_WIDTH=String(Ce),h.BVH_STACK_DEPTH=String(Ti),h.BVH_TFAR_PAD=String(Fl),d.push({origin:"glsl/core/data_texture.glsl",source:wu}),d.push({origin:"components/accel/bvh/bvh.glsl",source:uu})),i&&e.program.intersection.instanceAccel==="cwbvh"&&(h.CWBVH_STACK_DEPTH=String(Ai),d.push({origin:"components/accel/cwbvh/cwbvh.glsl",source:hu}),m.push({name:mu,source:`extern:${us}`,samplerType:"usampler2D"})),u&&d.push({origin:"components/intersection/mesh/mesh.glsl",source:fu}),u&&m.push({name:"u_data_vertices",source:"extern:data_vertices"},{name:"u_data_indices",source:"extern:data_indices"},{name:"u_data_normals",source:"extern:data_normals"},{name:"u_data_uvs",source:"extern:data_uvs"});const f=On[e.program.intersection.meshTraversal],_=Fn[e.program.intersection.instanceAccel];(n&&f.nodeTexture||e.meshes.some(k=>k.closed)||e.instanceBatches.some(k=>k.prototype.backend==="mesh")||i&&_.tlasTexture||r)&&m.push({name:"u_data_nodes",source:"extern:data_nodes"}),(i||r)&&m.push({name:"u_data_records",source:"extern:data_records"});const R=r?e.meshes.filter(k=>!a.tabledMeshOrdinals.includes(k.ordinal)):e.meshes;n&&d.push({origin:"generated:mesh-dispatch",source:Lu(e.meshes,F,e.program.intersection.meshTraversal,c,R)}),i&&d.push({origin:"generated:instance-dispatch",source:Pu(e.instanceBatches,F,e.program.intersection.instanceAccel,c,!r,z)}),r&&d.push({origin:"generated:scene-table",source:Nu(a,e,c,F)});const T=e.program.materials.regionLookup==="data"&&r&&e.sceneTable!==void 0&&e.sceneTable.regionMaterialsBase>=0;d.push({origin:"generated:material-of",source:T?Fu(e.sceneTable.regionMaterialsBase,e.ambientMedium):Ou(e.objects,e.meshes,e.instanceBatches,e.ambientMedium)}),e.materials.some(k=>pt(k.model))&&d.push({origin:"generated:ior-of",source:T?Bu(e.meshes,e.instanceBatches,e.materials,e.program.measurement.color):qu(e.objects,e.meshes,e.instanceBatches,e.materials,e.program.measurement.color)});const I=e.program.dispersion;if(I!==null&&I.regions.length>0){const k=I.indexMaterials.map(K=>`mat == ${K}`).join(" || "),X=I.regions.map(K=>`from == ${K} || to == ${K}`).join(" || ");d.push({origin:"generated:surface-dispersion",source:`bool surface_uses_dispersion(int mat, int from, int to) { return (${k}) && (${X}); }`})}d.push({origin:"generated:scene-region-at",source:Mu(e.objects,e.meshes,e.instanceBatches,e.program.intersection.instanceAccel,c,a)});const N=[...e.objects.filter(k=>Q(k.type).thin).map(k=>k.index),...e.meshes.filter(k=>!k.closed).map(k=>k.index),...e.instanceBatches.filter(k=>k.hasInterior!==!0).map(k=>k.index)];d.push({origin:"generated:scene-intersect",source:zu({primitive:V.length>0,mesh:n&&R.length>0,instanced:i&&!r,table:r},N,F)});const D=[{name:"scene_intersect",signature:"bool scene_intersect(Ray ray, out Hit hit)"},{name:"scene_region_at",signature:"int scene_region_at(vec3 p)"},{name:"material_of",signature:"int material_of(int region)"}];F&&D.push({name:"scene_intersect_any",signature:"bool scene_intersect_any(Ray ray, float maxDist)"}),e.materials.some(k=>pt(k.model))&&D.push({name:"ior_of",signature:"float ior_of(int region, vec3 p, Wavelengths wl)"}),I!==null&&I.regions.length>0&&D.push({name:"surface_uses_dispersion",signature:"bool surface_uses_dispersion(int mat, int from, int to)"});const M=["scene_region_at"];if(l&&(D.push({name:"data_texel1d",signature:"ivec2 data_texel1d(uint i)"}),M.push("data_texel1d")),e.program.intersection.drivenPlacement||i||g||s){const k=e.meshes.some(ve=>je(ve.placement)),X=["placement_rigid","placement_scale",...g||k||i||s?["placement_dir","placement_normal"]:[]],K={placement_rigid:"vec3 placement_rigid(vec4 q, vec4 ts, vec3 p)",placement_dir:"vec3 placement_dir(vec4 q, vec3 d)",placement_normal:"vec3 placement_normal(vec4 q, vec3 n)",placement_scale:"float placement_scale(vec4 ts)"};D.push(...X.map(ve=>({name:ve,signature:K[ve]}))),M.push(...X)}return{...fe("intersection"),blocks:d,defines:h,uniforms:x,parameters:v,textures:m,provides:D,requires:M}}function Eu(e,t,n){const i=new Set,r=new Map;for(const a of[...e,...t,...n].sort((s,o)=>s.index-o.index)){const s=a.name!==void 0?Su(a.name):`object_${a.index}`;let o=s,l=2;for(;i.has(o);)o=`${s}_${l++}`;i.add(o),r.set(a.index,o)}return r}function Su(e){let t=e.replace(/[^A-Za-z0-9_]/g,"_").replace(/_+/g,"_");return/^[0-9]/.test(t)&&(t="o_"+t),t}function Gt(e,t){return e.name===void 0||(e.intersect==="march"?e.placement!==void 0&&je(e.placement):e.placement!==void 0)?null:`shape_${t.get(e.index)}`}function Tu(e,t){const n=[];for(const i of e){const r=Gt(i,t);if(r===null)continue;const a=Q(i.type);n.push(`const ${ce(a)} ${r} = ${Qe(a,i.parameters)};`)}return n.length===0?null:["// Generated named shapes (authored names, constant placement — compile-time data)",...n].join(`
`)}function Ru(e,t,n){const i=[];i.push("// Generated per-object signed fields (containment targets — impl-plan-sdf-as-shape T5)");const r=[...new Set(t.map(a=>a.type))];for(const a of r)i.push(`float sdf_leaf_field_${a}(vec3 p, uint rbase);`);r.length>0&&i.push("");for(const a of e){if(i.push(`float sdf_${n.get(a.index)}(vec3 p) {`),a.placement!==void 0&&je(a.placement)){const s=a.placement;i.push(`    p = placement_rigid(${s.uniformQ}, ${s.uniformTS}, p);`),i.push(`    float s = placement_scale(${s.uniformTS});`),i.push(`    return ${Pr(a,n,"s")};`)}else{const s=a.placement;s!==void 0&&i.push(...Au(s));const o=s===void 0||wa(s.scale)?"":`${G(s.scale)} * `;i.push(`    return ${o}${Pr(a,n)};`)}i.push("}"),i.push("")}return i.join(`
`)}function Lr(e,t,n,i){const r=Q(e.type),a=ku(e.placement),s=i??"hit.t",o=["    {"];for(const m of a.setup)o.push(`        ${m}`);const l=a.local?"lray":"ray";a.local&&o.push(`        Ray lray = make_ray(${a.ro}, ${a.rd}, ray.wl);`);let u=a.scale===void 0?Gt(e,t):null;u===null&&(o.push(`        ${ce(r)} shape = ${Qe(r,e.parameters,a.scale)};`),u="shape");const c=`${l}.origin + t * ${l}.direction`,d=(m,p)=>{const g=`${r.type}_sdf_intersect(${l}, ${u}, ${m}, ${p}, t)`;return i!==null?[`if (${g} && t < ${s}) return true;`]:[`if (${g} && t < hit.t) {`,...wt("    ",{nWorld:a.nWorld(`${r.type}_sdf_normal(${c}, ${u})`),region:e.index,uv:yt(r,c,u,n),eps:"MARCH_CLEARANCE"}),"}"]},h=r.marchBound;if(h===void 0||h==="unbounded")for(const m of d("0.0",s))o.push(`        ${m}`);else{const m=h==="self"?r.type:h.type,p=h==="self"?u:Qe(Q(h.type),h.values(e.parameters),a.scale);o.push("        float b0, b1;"),o.push(`        if (${m}_interval(${l}, ${p}, b0, b1)) {`);for(const g of d("b0",`min(b1, ${s})`))o.push(`            ${g}`);o.push("        }")}return o.push("    }"),o}function ku(e){if(e===void 0)return{setup:[],local:!1,ro:"ray.origin",rd:"ray.direction",nWorld:o=>o};if(je(e))return{setup:[`float s = placement_scale(${e.uniformTS});`],local:!0,ro:`placement_rigid(${e.uniformQ}, ${e.uniformTS}, ray.origin)`,rd:`placement_dir(${e.uniformQ}, ray.direction)`,scale:"s",nWorld:o=>`placement_normal(${e.uniformQ}, ${o})`};const t=e,n=Zn(t);if(n==="identity")return{setup:[],local:!1,ro:"ray.origin",rd:"ray.direction",nWorld:o=>o};const i=t.translation;if(n==="translation")return{setup:[],local:!0,ro:`ray.origin - ${ne(i)}`,rd:"ray.direction",nWorld:o=>o};const r=lt(_t(t.rotation)),a=lt(t.rotation),s=Et(i)?"ray.origin":`(ray.origin - ${ne(i)})`;return{setup:[],local:!0,ro:`${Be(r)} * ${s}`,rd:`${Be(r)} * ray.direction`,scale:n==="similarity"?G(t.scale):void 0,nWorld:Ue(t.rotation)?o=>o:o=>`${Be(a)} * ${o}`}}function Au(e){const t=Zn(e);if(t==="identity")return[];const n=e.translation,i=Et(n)?"p":`(p - ${ne(n)})`;if(t==="translation")return[`    p = p - ${ne(n)};`];if(t==="rigid")return[`    p = ${Be(lt(_t(e.rotation)))} * ${i};`];if(Ue(e.rotation))return[`    p = ${i} / ${G(e.scale)};`];const r=lt(_t(e.rotation)).map(a=>a/e.scale);return[`    p = ${Be(r)} * ${i};`]}function Pr(e,t,n){const i=Gt(e,t);return i!==null?`${e.type}_sdf(p, ${i})`:Ea(Q(e.type),e.parameters,{point:"p",scale:n})}function yt(e,t,n,i){return e.uvChart&&i?`hit.uv = ${e.type}_uv(${t}, ${n});`:"hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);"}function wt(e,t){return["hit.t = t; found = true;","hit.p = ambient_geodesic(ray.origin, ray.direction, t);",`hit.eps = ${t.eps};`,`hit.frame = ambient_frame(hit.p, ${t.nWorld});`,"hit.ng = hit.frame.n;   // a primitive's normal is its true surface normal",`hit.region_owner = ${t.region};`,`hit.element = ${t.element??"0"};`,t.uv].map(n=>e+n)}function ps(e){if(je(e))return{q:e.uniformQ,ts:e.uniformTS};const t=Dn(e);return{q:or(t.q),ts:or(t.ts)}}function Mr(e,t,n,i){const r=Q(e.type),a=ce(r),s=[];if(e.placement!==void 0){const{q:u,ts:c}=ps(e.placement);return s.push("    {"),s.push(`        Ray lray = make_ray(placement_rigid(${u}, ${c}, ray.origin), placement_dir(${u}, ray.direction), ray.wl);`),s.push(`        float s = placement_scale(${c});`),i!==null?(s.push(`        if (${Dr(e,"lray",t,"s")} && t < ${i}) return true;`),s.push("    }"),s):(s.push(`        ${a} shape = ${Qe(r,e.parameters,"s")};`),s.push(`        if (${r.type}_intersect(lray, shape, t) && t < hit.t) {`),s.push(...wt("            ",{nWorld:`placement_normal(${u}, ${r.type}_normal(lray.origin + t * lray.direction, shape))`,region:e.index,uv:yt(r,"lray.origin + t * lray.direction","shape",n),eps:"spawn_eps_fp(hit.p)"})),s.push("        }"),s.push("    }"),s)}if(i!==null)return s.push(`    if (${Dr(e,"ray",t)} && t < ${i}) return true;`),s;const o=Gt(e,t),l=o??"shape";return s.push("    {"),o===null&&s.push(`        ${a} shape = ${Qe(r,e.parameters)};`),s.push(`        if (${r.type}_intersect(ray, ${l}, t) && t < hit.t) {`),s.push(...wt("            ",{nWorld:`${r.type}_normal(hit.p, ${l})`,region:e.index,uv:yt(r,"hit.p",l,n),eps:"spawn_eps_fp(hit.p)"})),s.push("        }"),s.push("    }"),s}function $u(e,t,n,i){const r=["// Generated primitive dispatch (closed forms + bounded marches, one list)"];r.push("bool primitive_intersect(Ray ray, inout Hit hit) {"),r.push("    bool found = false;"),r.push("    float t;");for(const a of e)r.push(...a.intersect==="march"?Lr(a,n,i,null):Mr(a,n,i,null));if(r.push("    return found;"),r.push("}"),t){r.push(""),r.push("bool primitive_intersect_any(Ray ray, float maxDist) {"),r.push("    float t;");for(const a of e)r.push(...a.intersect==="march"?Lr(a,n,i,"maxDist"):Mr(a,n,i,"maxDist"));r.push("    return false;"),r.push("}")}return r.join(`
`)}function Dr(e,t,n,i){const r=Gt(e,n);return r!==null?`${e.type}_intersect(${t}, ${r}, t)`:Jo(Q(e.type),e.parameters,t,i)}function Iu(e,t){const n=Q(e.type);if(n.thin)return"1.0e20";const i=Gt(e,t);return i!==null?`${e.type}_sdf(p, ${i})`:Ui(n,e.parameters,{point:"p"})}function Cr(e){if(je(e))return{setup:[`float s = placement_scale(${e.uniformTS});`],ro:`placement_rigid(${e.uniformQ}, ${e.uniformTS}, ray.origin) / s`,rd:`placement_dir(${e.uniformQ}, ray.direction) / s`,nWorld:u=>`placement_normal(${e.uniformQ}, ${u})`};const t=e,n=Zn(t);if(n==="identity")return{setup:[],ro:"ray.origin",rd:"ray.direction",nWorld:u=>u};const i=t.translation;if(n==="translation")return{setup:[],ro:`ray.origin - ${ne(i)}`,rd:"ray.direction",nWorld:u=>u};const r=lt(_t(t.rotation)),a=n==="rigid"?r:r.map(u=>u/t.scale),s=Et(i)?"ray.origin":`(ray.origin - ${ne(i)})`,o=lt(t.rotation),l=Ue(t.rotation)?u=>u:u=>`${Be(o)} * ${u}`;return{setup:[],ro:`${Be(a)} * ${s}`,rd:`${Be(a)} * ray.direction`,nWorld:l}}function Lu(e,t,n,i,r){const a=[`// Generated mesh dispatch (ray-into-local; ${n} engine)`],s=On[n];for(const o of e){const l=Cr(o.placement),u=s.nearestCall(o.slot,{smooth:o.smooth,triCount:o.triCount,ro:l.ro,rd:l.rd});a.push(`bool mesh_${i.get(o.index)}(Ray ray, inout Hit hit) {`),a.push(...l.setup.map(c=>`    ${c}`)),a.push("    vec3 nLocal, gLocal; vec2 uv;"),a.push(`    if (${u}) {`),a.push("        hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);"),a.push("        hit.eps = spawn_eps_fp(hit.p);   // a triangle test is fp-accurate"),a.push(`        hit.frame = ambient_frame(hit.p, normalize(${l.nWorld("nLocal")}));`),a.push(`        hit.ng = normalize(${l.nWorld("gLocal")});   // the triangle's plane normal`),a.push(`        hit.region_owner = ${o.index};`),a.push("        hit.element = 0;   // per-triangle refs are a future tenant"),a.push("        hit.uv = uv;"),a.push("        return true;"),a.push("    }"),a.push("    return false;"),a.push("}"),a.push("")}if(r.length>0){a.push("bool mesh_intersect(Ray ray, inout Hit hit) {"),a.push("    bool found = false;");for(const o of r)a.push(`    if (mesh_${i.get(o.index)}(ray, hit)) found = true;`);a.push("    return found;"),a.push("}")}if(t){a.push("");for(const o of e){const l=Cr(o.placement),u=s.anyCall(o.slot,{triCount:o.triCount,ro:l.ro,rd:l.rd});a.push(`bool mesh_any_${i.get(o.index)}(Ray ray, float maxDist) {`),a.push(...l.setup.map(c=>`    ${c}`)),a.push(`    return ${u};`),a.push("}")}if(r.length>0){a.push("bool mesh_intersect_any(Ray ray, float maxDist) {");for(const o of r)a.push(`    if (mesh_any_${i.get(o.index)}(ray, maxDist)) return true;`);a.push("    return false;"),a.push("}")}}return a.join(`
`)}function fs(e,t){const n="xyzw";let i=0;const r=e.params.map(a=>{const s=a.shape==="vec3"?3:1,o=n.slice(i,i+s);return i+=s,`${t}.${o}`});return`${ce(e)}(${r.join(", ")})`}function Nr(e,t,n,i){const r=i??e.slot.placementsBase;if(e.prototype.backend==="primitive"&&e.prototype.record==="params"){const m=Q(e.prototype.shapeType),p=[`vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${r} + i)), 0);`,`${ce(m)} shape = ${fs(m,"rec")};`,"float t;"];return t?[...p,`if (${e.prototype.shapeType}_intersect(ray, shape, t) && t < maxDist) return true;`]:[...p,`if (${e.prototype.shapeType}_intersect(ray, shape, t) && t < hit.t) {`,...wt("    ",{nWorld:`${e.prototype.shapeType}_normal(hit.p, shape)`,region:e.index,element:"i",uv:yt(m,"hit.p","shape",n),eps:"spawn_eps_fp(hit.p)"}),"}"]}const a=[`vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${r} + 2 * i)), 0);`,`vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${r} + 2 * i + 1)), 0);`,"float s = placement_scale(ts);"];if(e.prototype.backend==="mesh"){const m=e.prototype.geometrySlot,p=["vec3 ro = placement_rigid(q, ts, ray.origin) / s;","vec3 rd = placement_dir(q, ray.direction) / s;"];return t?[...a,...p,`if (mesh_any_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${m.vbase}u, ${m.tbase}u, ${m.nbase}u, ro, rd, maxDist)) return true;`]:[...a,...p,"vec3 nLocal, gLocal; vec2 uv;",`if (mesh_nearest_bvh(u_data_vertices, u_data_indices, u_data_normals, u_data_uvs, u_data_nodes, ${m.vbase}u, ${m.tbase}u, ${m.nbase}u, ${e.prototype.smooth}, ro, rd, hit.t, nLocal, gLocal, uv)) {`,"    found = true;","    hit.element = i;   // the leaf-order placement index (attribute rows read it)","    hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);","    hit.eps = spawn_eps_fp(hit.p);   // a triangle test is fp-accurate","    hit.frame = ambient_frame(hit.p, normalize(placement_normal(q, nLocal)));","    hit.ng = normalize(placement_normal(q, gLocal));   // the triangle's plane normal",`    hit.region_owner = ${e.index};`,"    hit.uv = uv;","}"]}const s=Q(e.prototype.shapeType),o=e.prototype.intersect==="march",l=["vec3 ro = placement_rigid(q, ts, ray.origin);","vec3 rd = placement_dir(q, ray.direction);   // unit — <type>_intersect assumes it","Ray lray = make_ray(ro, rd, ray.wl);",`${ce(s)} shape = ${Qe(s,e.prototype.parameters,"s")};`,"float t;"],u=s.marchBound,c=o&&u!==void 0&&u!=="unbounded"?["float b0, b1;",`if (!${u==="self"?s.type:u.type}_interval(lray, ${u==="self"?"shape":Qe(Q(u.type),u.values(e.prototype.parameters),"s")}, b0, b1)) continue;`]:o?["float b0 = 0.0, b1 = 1.0e20;"]:[],d=m=>o?`${s.type}_sdf_intersect(lray, shape, b0, min(b1, ${m}), t)`:`${s.type}_intersect(lray, shape, t)`,h=o?`${s.type}_sdf_normal(lray.origin + t * lray.direction, shape)`:`${s.type}_normal(lray.origin + t * lray.direction, shape)`;return t?[...a,...l,...c,`if (${d("maxDist")} && t < maxDist) return true;`]:[...a,...l,...c,`if (${d("hit.t")} && t < hit.t) {`,...wt("    ",{nWorld:`placement_normal(q, ${h})`,region:e.index,element:"i",uv:yt(s,"lray.origin + t * lray.direction","shape",n),eps:o?"MARCH_CLEARANCE":"spawn_eps_fp(hit.p)"}),"}"]}function Pu(e,t,n,i,r,a){const s=[`// Generated instance dispatch (${n} — impl-plan-tlas)`],o=Fn[n],l=u=>n==="cwbvh"?u.slot.cwbvhRecordsBase:void 0;for(const u of e)s.push(`bool instance_${i.get(u.index)}(Ray ray, inout Hit hit) {`),s.push("    bool found = false;"),s.push(...o.walk(u.slot,u.instanceCount,"hit.t",Nr(u,!1,a,l(u)))),s.push("    return found;"),s.push("}"),s.push("");if(r){s.push("bool instanced_intersect(Ray ray, inout Hit hit) {"),s.push("    bool found = false;");for(const u of e)s.push(`    if (instance_${i.get(u.index)}(ray, hit)) found = true;`);s.push("    return found;"),s.push("}")}if(t){s.push("");for(const u of e)s.push(`bool instance_any_${i.get(u.index)}(Ray ray, float maxDist) {`),s.push(...o.walk(u.slot,u.instanceCount,"maxDist",Nr(u,!0,a,l(u)))),s.push("    return false;"),s.push("}");if(r){s.push("bool instanced_intersect_any(Ray ray, float maxDist) {");for(const u of e)s.push(`    if (instance_any_${i.get(u.index)}(ray, maxDist)) return true;`);s.push("    return false;"),s.push("}")}}return s.join(`
`)}function Mu(e,t,n,i,r,a){const s=["// Generated point classification (§2.7 innermost-wins)"];s.push("int scene_region_at(vec3 p) {"),s.push("    int region = -1;"),s.push("    float best = -1.0e20;   // best = least-negative inside distance so far"),s.push("    float d;");for(const o of e)if(!(a!==void 0&&o.tabled===!0)){if(o.intersect==="march"){s.push(`    d = sdf_${r.get(o.index)}(p);`),s.push(`    if (d < 0.0 && d > best) { best = d; region = ${o.index}; }`);continue}if(o.placement!==void 0&&!Q(o.type).thin){const{q:l,ts:u}=ps(o.placement);s.push(`    { vec3 lp = placement_rigid(${l}, ${u}, p); float s = placement_scale(${u});`),s.push(`      d = ${Ui(Q(o.type),o.parameters,{point:"lp",scale:"s"})}; }`)}else s.push(`    d = ${Iu(o,r)};`);s.push(`    if (d < 0.0 && d > best) { best = d; region = ${o.index}; }`)}if(a!==void 0&&(a.solidCount>0||a.sdfRecords.some(o=>o.solid))){const o=a.kinds.filter(d=>Q(d.type).thin!==!0),l=a.sdfKinds.filter(d=>Q(d.type).thin!==!0),u=a.sdfRecords.filter(d=>d.solid).length,c=["for (int j = 0; j < cnt; j++) {",`    vec4 L = texelFetch(u_data_records, data_texel1d(${a.slot.leafListBase}u + uint(off + j)), 0);`,"    int lk = int(L.x); int lref = int(L.y);","    uint rbase; bool solid = false;",`    if (lk == ${Zt}) { rbase = ${a.slot.analyticBase}u + uint(lref) * ${Ze}u; solid = lref < ${a.solidCount}; }`];a.sdfKinds.length>0&&c.push(`    else if (lk == ${Jt}) { rbase = ${a.slot.analyticBase}u + (${a.analyticCount}u + uint(lref)) * ${Ze}u; solid = lref < ${u}; }`),c.push("    else continue;   // mesh / batch leaves: containment handled outside the descent"),c.push("    if (!solid) continue;"),c.push("    vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);"),c.push("    float ds = 1.0e20;");for(const d of o){const h=Q(d.type);c.push(`    if (int(hdr.x) == ${d.code}) { ${ce(h)} shape = ${d.type}_from_record(u_data_records, rbase); ds = ${d.type}_sdf(p, shape); }`)}for(const d of l)c.push(`    if (int(hdr.x) == ${d.code}) ds = sdf_leaf_field_${d.type}(p, rbase);`);c.push("    if (ds < 0.0 && ds > best) { best = ds; region = int(hdr.y); }"),c.push("}"),s.push(...Pa(a.slot.tlasBase,c))}for(const o of t){if(!o.closed)continue;const l=o.localBox,u=o.slot,c=`${u.vbase}u, ${u.tbase}u, ${u.nbase}u`;s.push(`    { // closed mesh ${r.get(o.index)??o.index}`),s.push("      vec3 lp = p; float ms = 1.0;"),s.push(...Cu(o.placement).map(d=>`      ${d}`)),s.push("      d = 1.0e20;"),s.push(`      if (all(greaterThanEqual(lp, ${ne(l.min)})) && all(lessThanEqual(lp, ${ne(l.max)}))`),s.push(`          && mesh_inside_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${c}, lp)) {`),s.push(`          d = -ms * mesh_closest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${c}, lp);`),s.push("      } }"),s.push(`    if (d < 0.0 && d > best) { best = d; region = ${o.index}; }`)}for(const o of n)o.hasInterior===!0&&(s.push(`    { // instanced batch ${r.get(o.index)??o.index} — containment`),s.push(...Du(o,i).map(l=>`    ${l}`)),s.push("    }"));return s.push("    return region;"),s.push("}"),s.join(`
`)}function Du(e,t){const n=e.slot.placementsBase,i=[];if(e.prototype.backend==="primitive"&&e.prototype.record==="params"){const r=Q(e.prototype.shapeType);i.push(`vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${n} + i)), 0);`,`${ce(r)} shape = ${fs(r,"rec")};`,`float ds = ${e.prototype.shapeType}_sdf(p, shape);`)}else if(e.prototype.backend==="mesh"){const r=e.prototype.geometrySlot;i.push(`vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${n} + 2 * i)), 0);`,`vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${n} + 2 * i + 1)), 0);`,"float s = placement_scale(ts);","vec3 lp = placement_rigid(q, ts, p) / s;   // mesh data is UNSCALED (§5.2)","float ds = 1.0e20;",`if (mesh_inside_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${r.vbase}u, ${r.tbase}u, ${r.nbase}u, lp)) {`,`    ds = -s * mesh_closest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${r.vbase}u, ${r.tbase}u, ${r.nbase}u, lp);`,"}")}else{const r=Q(e.prototype.shapeType);i.push(`vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${n} + 2 * i)), 0);`,`vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${n} + 2 * i + 1)), 0);`,"float s = placement_scale(ts);","vec3 lp = placement_rigid(q, ts, p);",`float ds = ${Ui(r,e.prototype.parameters,{point:"lp",scale:"s"})};`)}return i.push(`if (ds < 0.0 && ds > best) { best = ds; region = ${e.index}; }`),t==="linear"?[`for (int i = 0; i < ${e.instanceCount}; i++) {`,...i.map(r=>`    ${r}`),"}"]:Pa(e.slot.tlasBase,["for (int j = 0; j < cnt; j++) {","    int i = off + j;",...i.map(r=>`    ${r}`),"}"]).map(r=>r.replace(/^ {4}/,""))}function Cu(e){if(je(e))return[`lp = placement_rigid(${e.uniformQ}, ${e.uniformTS}, lp);`,`ms = placement_scale(${e.uniformTS});`,"lp /= ms;"];const t=e,n=Zn(t);if(n==="identity")return[];const i=t.translation,r=Et(i)?"lp":`(lp - ${ne(i)})`;if(n==="translation")return[`lp = lp - ${ne(i)};`];if(n==="rigid")return[`lp = ${Be(lt(_t(t.rotation)))} * ${r};`];if(Ue(t.rotation))return[`lp = ${r} / ${G(t.scale)};`,`ms = ${G(t.scale)};`];const a=lt(_t(t.rotation)).map(s=>s/t.scale);return[`lp = ${Be(a)} * ${r};`,`ms = ${G(t.scale)};`]}function Or(e,t,n){const i=Q(e.type),r=ce(i),a=ms(i),s=n??"hit.t",o="lray.origin + t * lray.direction",l=[`        if (int(hdr.x) == ${e.code}) {`];l.push(`            ${r} shape = ${e.type}_from_record(u_data_records, rbase);`),l.push(`            vec4 rq = texelFetch(u_data_records, data_texel1d(rbase + ${a}u), 0);`),l.push(`            vec4 rts = texelFetch(u_data_records, data_texel1d(rbase + ${a+1}u), 0);`),l.push("            Ray lray = make_ray(placement_rigid(rq, rts, ray.origin), placement_dir(rq, ray.direction), ray.wl);");const u=`${e.type}_sdf_intersect(lray, shape, lt0, min(lt1, ${s}), t)`;return n!==null?l.push(`            if (${u} && t < ${s}) return true;`):(l.push(`            if (${u} && t < hit.t) {`),l.push(...wt("                ",{nWorld:`placement_normal(rq, ${e.type}_sdf_normal(${o}, shape))`,region:"int(hdr.y)",uv:yt(i,o,"shape",t),eps:"MARCH_CLEARANCE"})),l.push("            }")),l.push("        }"),l}function Nu(e,t,n,i){const r=["// Generated scene table (fable-object-tables)"],a=e.slot,s=Ze,o=t.program.materials.materialsReadUv,l=[...new Set([...e.kinds.map(c=>c.type),...e.sdfKinds.map(c=>c.type)])];for(const c of l)r.push(_u(Q(c)));r.push("");for(const c of e.sdfKinds){const d=Q(c.type),h=ce(d),m=ms(d);r.push(`float sdf_leaf_field_${c.type}(vec3 p, uint rbase) {`),r.push(`    ${h} shape = ${c.type}_from_record(u_data_records, rbase);`),r.push(`    vec4 rq = texelFetch(u_data_records, data_texel1d(rbase + ${m}u), 0);`),r.push(`    vec4 rts = texelFetch(u_data_records, data_texel1d(rbase + ${m+1}u), 0);`),r.push(`    return ${c.type}_sdf(placement_rigid(rq, rts, p), shape);`),r.push("}")}e.sdfKinds.length>0&&r.push("");const u=t.meshes.filter(c=>e.tabledMeshOrdinals.includes(c.ordinal));r.push("bool scene_table_leaf(uint li, Ray ray, float lt0, float lt1, inout Hit hit) {"),r.push(`    vec4 L = texelFetch(u_data_records, data_texel1d(${a.leafListBase}u + li), 0);`),r.push("    int lk = int(L.x); int ref = int(L.y);"),r.push("    bool found = false;"),r.push(`    if (lk == ${Zt}) {`),r.push(`        uint rbase = ${a.analyticBase}u + uint(ref) * ${s}u;`),r.push("        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);"),r.push("        float t;");for(const c of e.kinds){const d=Q(c.type);r.push(`        if (int(hdr.x) == ${c.code}) {`),r.push(`            ${ce(d)} shape = ${c.type}_from_record(u_data_records, rbase);`),r.push(`            if (${c.type}_intersect(ray, shape, t) && t < hit.t) {`),r.push(...wt("                ",{nWorld:`${c.type}_normal(hit.p, shape)`,region:"int(hdr.y)",uv:yt(d,"hit.p","shape",t.program.materials.materialsReadUv),eps:"spawn_eps_fp(hit.p)"})),r.push("            }"),r.push("        }")}r.push(`    } else if (lk == ${Bn}) {`);for(const c of u)r.push(`        if (ref == ${c.ordinal}) { if (mesh_${n.get(c.index)}(ray, hit)) found = true; }`);if(e.sdfKinds.length>0){r.push(`    } else if (lk == ${Jt}) {`),r.push(`        uint rbase = ${a.analyticBase}u + (${e.analyticCount}u + uint(ref)) * ${s}u;`),r.push("        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);"),r.push("        float t;");for(const c of e.sdfKinds)r.push(...Or(c,o,null))}r.push("    } else {");for(const c of t.instanceBatches)r.push(`        if (ref == ${c.ordinal}) { if (instance_${n.get(c.index)}(ray, hit)) found = true; }`);if(r.push("    }"),r.push("    return found;"),r.push("}"),r.push(""),r.push("bool scene_table_intersect(Ray ray, inout Hit hit) {"),r.push("    bool found = false;"),r.push(...Ri(a.tlasBase,"hit.t",["for (int j = 0; j < cnt; j++) { if (scene_table_leaf(uint(off + j), ray, lt0, lt1, hit)) found = true; }"],!0)),r.push("    return found;"),r.push("}"),i){r.push(""),r.push("bool scene_table_leaf_any(uint li, Ray ray, float lt0, float lt1, float maxDist) {"),r.push(`    vec4 L = texelFetch(u_data_records, data_texel1d(${a.leafListBase}u + li), 0);`),r.push("    int lk = int(L.x); int ref = int(L.y);"),r.push(`    if (lk == ${Zt}) {`),r.push(`        uint rbase = ${a.analyticBase}u + uint(ref) * ${s}u;`),r.push("        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);"),r.push("        float t;");for(const c of e.kinds){const d=Q(c.type);r.push(`        if (int(hdr.x) == ${c.code}) { ${ce(d)} shape = ${c.type}_from_record(u_data_records, rbase); if (${c.type}_intersect(ray, shape, t) && t < maxDist) return true; }`)}r.push(`    } else if (lk == ${Bn}) {`);for(const c of u)r.push(`        if (ref == ${c.ordinal}) { if (mesh_any_${n.get(c.index)}(ray, maxDist)) return true; }`);if(e.sdfKinds.length>0){r.push(`    } else if (lk == ${Jt}) {`),r.push(`        uint rbase = ${a.analyticBase}u + (${e.analyticCount}u + uint(ref)) * ${s}u;`),r.push("        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);"),r.push("        float t;");for(const c of e.sdfKinds)r.push(...Or(c,o,"maxDist"))}r.push("    } else {");for(const c of t.instanceBatches)r.push(`        if (ref == ${c.ordinal}) { if (instance_any_${n.get(c.index)}(ray, maxDist)) return true; }`);r.push("    }"),r.push("    return false;"),r.push("}"),r.push(""),r.push("bool scene_table_intersect_any(Ray ray, float maxDist) {"),r.push(...Ri(a.tlasBase,"maxDist",["for (int j = 0; j < cnt; j++) { if (scene_table_leaf_any(uint(off + j), ray, lt0, lt1, maxDist)) return true; }"],!0)),r.push("    return false;"),r.push("}")}return r.join(`
`)}function Ou(e,t,n,i){const r=["// Generated region -> material table (§2.3), across every geometry class"];r.push("int material_of(int region) {");const a=[...e,...t,...n];for(const s of a.sort((o,l)=>o.index-l.index))r.push(`    if (region == ${s.index}) return ${s.materialId};`);return r.push(`    return ${i};`),r.push("}"),r.join(`
`)}function Fu(e,t){return["// Generated region -> material lookup (impl-plan-region-materials): DATA form —","// ids packed 4/texel in the records channel at the ledger-baked base.","int material_of(int region) {",`    if (region < 0) return ${t};`,`    vec4 ids = texelFetch(u_data_records, data_texel1d(uint(${e} + (region >> 2))), 0);`,"    int c = region & 3;","    float id = c == 0 ? ids.x : c == 1 ? ids.y : c == 2 ? ids.z : ids.w;","    return int(id + 0.5);","}"].join(`
`)}function Bu(e,t,n,i){const r=["// Generated material -> IOR (impl-plan-region-materials: the region half is data)"];r.push("float ior_of_material(int mat, vec3 p, Wavelengths wl) {");for(const s of n){if(s.medium?.ior!==void 0){r.push(`    if (mat == ${s.id}) return ${sn(s.medium.ior,i)};   // '${s.name}' — deflecting: the medium's n(p)`);continue}if(!pt(s.model))continue;const o=Nn(s.model),l=o!==void 0?s.values[o.source]:void 0;if(l===void 0)continue;const u=sn(l,i);r.push(`    if (mat == ${s.id}) return ${u};`)}r.push("    return 1.0;"),r.push("}"),r.push(""),r.push("float ior_of(int region, vec3 p, Wavelengths wl) {"),r.push("    if (region < 0) return 1.0;");const a=new Map(n.map(s=>[s.id,s]));for(const s of e){const o=a.get(s.materialId);!s.closed&&o!==void 0&&(o.medium?.ior!==void 0||pt(o.model))&&r.push(`    if (region == ${s.index}) return 1.0;   // open mesh (thin): the baked table excluded it`)}for(const s of t){const o=a.get(s.materialId);s.hasInterior!==!0&&o!==void 0&&(o.medium?.ior!==void 0||pt(o.model))&&r.push(`    if (region == ${s.index}) return 1.0;   // batch without containment (thin): no interior`)}return r.push("    return ior_of_material(material_of(region), p, wl);"),r.push("}"),r.join(`
`)}function qu(e,t,n,i,r){const a=new Map(i.map(o=>[o.id,o])),s=["// Generated region -> IOR table (§2.3 family; p = the GRIN-interface point argument)"];s.push("float ior_of(int region, vec3 p, Wavelengths wl) {");for(const o of[...e,...t.filter(l=>l.closed),...n.filter(l=>l.hasInterior===!0)].sort((l,u)=>l.index-u.index)){const l=a.get(o.materialId);if(!l)continue;if(l.medium?.ior!==void 0){s.push(`    if (region == ${o.index}) return ${sn(l.medium.ior,r)};   // '${l.name}' — deflecting: the medium's n(p)`);continue}if(!pt(l.model))continue;const u=Nn(l.model),c=u!==void 0?l.values[u.source]:void 0;if(c===void 0)continue;const d=sn(c,r);s.push(`    if (region == ${o.index}) return ${d};`)}return s.push("    return 1.0;"),s.push("}"),s.join(`
`)}function zu(e,t,n){const i=["// Generated scene_intersect dispatcher"];return t.length>0&&(i.push("bool scene_region_thin(int region) {"),i.push(`    return ${t.map(r=>`region == ${r}`).join(" || ")};`),i.push("}"),i.push("")),i.push("bool scene_intersect(Ray ray, out Hit hit) {"),i.push("    hit.wl = ray.wl;"),i.push("    hit.t = MAX_DIST;   // running nearest = far clip; rest of hit undefined until a backend fills it"),i.push("    hit.eps = MARCH_CLEARANCE;   // conservative seed (the largest tier) — every arm overwrites; a missed arm degrades, never garbage"),i.push("    bool found = false;"),e.primitive&&i.push("    if (primitive_intersect(ray, hit)) found = true;"),e.mesh&&i.push("    if (mesh_intersect(ray, hit)) found = true;"),e.instanced&&i.push("    if (instanced_intersect(ray, hit)) found = true;"),e.table&&i.push("    if (scene_table_intersect(ray, hit)) found = true;"),i.push("    if (found) {"),i.push("        // §4.2/§4.3: one outside-probe along the outward normal; owner covers its own side."),i.push("        // Which side the ray is on, and where the probe lands, are GEOMETRIC facts: both use"),i.push("        // the geometric normal ng, never an interpolated or perturbed shading normal."),i.push("        int outside = scene_region_at(ambient_geodesic(hit.p, hit.ng, EPS_INTERFACE));"),i.push("        if (ambient_dot(ray.direction, hit.ng, hit.p) < 0.0) {"),i.push("            hit.region_from = outside;              // entering the owner"),i.push("            hit.region_to   = hit.region_owner;"),i.push("        } else {"),t.length>0?(i.push("            // Back-face hit on a zero-thickness owner: probe the entering (-n) side."),i.push("            hit.region_from = scene_region_thin(hit.region_owner)"),i.push("                ? scene_region_at(ambient_geodesic(hit.p, hit.ng, -EPS_INTERFACE))"),i.push("                : hit.region_owner;             // solid owners cover their own side")):i.push("            hit.region_from = hit.region_owner;     // exiting the owner"),i.push("            hit.region_to   = outside;"),i.push("            hit.frame = ambient_frame(hit.p, -hit.frame.n);   // §4.1: n faces region_from"),i.push("            hit.ng = -hit.ng;                                  // and so does the geometric normal"),i.push("        }"),i.push("    }"),i.push("    return found;"),i.push("}"),i.push(""),n&&(i.push("bool scene_intersect_any(Ray ray, float maxDist) {"),e.primitive&&i.push("    if (primitive_intersect_any(ray, maxDist)) return true;"),e.mesh&&i.push("    if (mesh_intersect_any(ray, maxDist)) return true;"),e.instanced&&i.push("    if (instanced_intersect_any(ray, maxDist)) return true;"),e.table&&i.push("    if (scene_table_intersect_any(ray, maxDist)) return true;"),i.push("    return false;"),i.push("}")),i.join(`
`)}const ju=`// Per-lane integral of exp(-sigma*s) over [0,len]. The zero-extinction limit is len.
// For small optical depth, a Taylor polynomial avoids subtracting exp(-tau) from 1.
// On [0,0.1], the omitted term in (1-exp(-tau))/tau is at most 0.1^5/720 < 1.4e-8.
Spectrum medium_absorption_integral(Spectrum sigma, float len) {
    Spectrum integral;
    for (int c = 0; c < SPECTRUM_N; ++c) {
        float tau = sigma[c] * len;
        integral[c] = tau < 0.1
            ? len * (1.0 + tau * (-0.5 + tau * (1.0/6.0 + tau * (-1.0/24.0 + tau/120.0))))
            : (1.0 - exp(-tau)) / sigma[c];
    }
    return integral;
}
`,Gu=`// medium_analytic.glsl — the v1 'analytic' volume strategy bodies (V1-C1: homogeneous,
// closed-form). NORMATIVE SOURCE: fable-volumetric-component.md §4 — transcribe, don't
// re-derive. Chromatic sampling is pbrt-v3's uniform CHANNEL SELECTION with the
// balance-heuristic weight over per-channel exponential pdfs (owner decision; bounded
// weights — NOT the σ̄ ratio-weight scheme of reference-implementations §5, superseded).
// Grayscale degeneracy check: scatter weight → σ_s/σ_t (single-scatter albedo), survival
// weight → 1 — the §7.2 "no weight on survival" pin is the special case of these formulas.

MediumSample medium_sample_analytic(MediumProperties m, Ray ray, float t_max, vec2 xi) {
    Spectrum sigma_t = m.sigma_a + m.sigma_s;

    int   c  = spectrum_sample_channel(xi.x);
    float sc = sigma_t[c];
    // Zero extinction has all its probability at infinity: survive this segment,
    // including xi.y == 0. A positive floor would invent collisions in vacuum.
    float t  = sc == 0.0 ? t_max : -log(1.0 - xi.y) / sc;

    MediumSample ms;
    ms.deflected = false;                             // straight-ray arm — never a GRIN exit
    ms.eta_scale = 1.0;                               // no index change on a straight segment
    ms.radiance = SPECTRUM_ZERO;                      // mandatory (§3 partition rule)
    if (t < t_max) {
        // Scatter event at t. pdf = (1/N) Σ_c σ_c e^{−σ_c t} (one-sample MIS over channels).
        Spectrum tr  = spectrum_exp(-sigma_t * t);
        float    pdf = spectrum_average(sigma_t * tr);
        ms.scattered = true;
        ms.t         = t;
        // The EVENT RAY (impl-plan-grin-media): every scattering arm reports its event's
        // position + incident direction — this one trivially (straight flight), the GRIN
        // arm because a bent event is not recomputable from (origin, dir, t).
        ms.exit_p    = ambient_geodesic(ray.origin, ray.direction, t);
        ms.exit_dir  = ray.direction;
        ms.weight    = m.sigma_s * tr / max(pdf, 1e-20);
    } else {
        // Survived to the boundary. pdf = P(t ≥ t_max) = (1/N) Σ_c e^{−σ_c t_max}.
        Spectrum tr  = spectrum_exp(-sigma_t * t_max);
        float    pdf = spectrum_average(tr);
        ms.scattered = false;
        ms.t         = t_max;
        ms.weight    = tr / max(pdf, 1e-20);
    }
    return ms;
}

// Seam 2 (per-segment shadow transmittance): exact Beer–Lambert over FULL σ_t — absorption
// plus out-scatter, the standard single-scattering shadow approximation. Residual ratio
// tracking degenerates to exactly this for homogeneous media (the heterogeneous upgrade is
// a strict superset). Caller clamps len finite (MAX_DIST) — inf × 0 = NaN guard (pbrt note).
Spectrum medium_transmittance_analytic(MediumProperties m, float len) {
    return spectrum_exp(-(m.sigma_a + m.sigma_s) * len);
}
`,Uu=`// delta_tracking.glsl — the heterogeneous-media null-collision bodies
// (fable-heterogeneous-media.md §3, as amended Jul 17 2026: transcribe-with-lottery).
//
// NORMATIVE SOURCE (transcribed, NOT re-derived): Kutz, Habel, Li, Novák 2017,
// "Spectral and Decomposition Tracking for Rendering Heterogeneous Volumes",
// TOG 36(4) — Algorithm 4 (spectral tracking) with the history-aware AVERAGE-based
// collision probabilities (Eq. 30–33; the paper's recommended variant, Fig. 10b:
// bounds path throughput, firefly-immune) and the local-weight identity
// w_star = mu_star / (mu_bar · P_star) (Eq. 15–16). Cross-checked against pbrt-v4
// (SampleT_maj, the VolPathIntegrator collision branches, SampleLd's ratio tracking).
//
// Deviations — declared-and-inert facts ONLY (full table: impl-plan-heterogeneous-media.md):
//   1. The absorption branch is a pure TERMINATOR (weight 0). Emission is NOT collected
//      there — it accumulates per tentative collision, pre-lottery, via the generated
//      medium_emission() accessor (impl-plan-medium-emission P3: with a scalar majorant
//      pbrt's per-collision emission term collapses to w ⊙ ε/σ̄; the two track-length
//      derivations live in that plan and are gated by the EMIT witnesses).
//   2. The papers' |·| guards negative sigma_n under non-bounding majorants; by D1
//      (the medium IS the ceiling-clamped field, applied inside scene_medium_properties)
//      sigma_t <= sigma_bar so sigma_n >= 0 — the max(…, 0.0) below is fp-safety only.
//   3. Scalar sigma_bar (v1) makes the majorant transmittance achromatic: pbrt's
//      per-channel T_maj normalizations collapse to 1 exactly (transmitted weight = the
//      accumulated w-hat; ratio update = sigma_n / sigma_bar).
//   Kutz §5.1.3 (P_a = 0 for non-emissive media) is the paper's own variance option
//   inside this same structure — noted, NOT enabled (owner decision: full lottery).
//
// EUCLIDEAN pin: t is an extrinsic distance, like the analytic bodies — but point
// advancement is spelled through ambient_geodesic() (a Euclidean no-op) so the one
// occupant convention holds; curved-space tracking is a research item, not a respell.
// RNG: xi carries the leading stratified draws (first jump, first lottery); the loop
// tail draws from the stream (random()) — the equiangular precedent (volumetric §2).
// Loop bound: tracking_cap below, derived per segment from σ̄ and the segment's length, so the
// bound never decides the picture (taxonomy §4.1). A walk that did run out would drop the rest of
// its segment — the attenuation still owed and the emission not yet collected.
// Depends on: scene_medium_properties (generated, returns the EFFECTIVE clamped field),
// medium_emission (generated: ε or the folded ZERO), random (sampler), structs_media
// (MediumSample), spectrum_* (core math), ambient_geodesic.

// The loop bound of a tracking walk over a segment of length t at majorant σ̄. Tentative
// collisions along the segment form a Poisson process of mean λ = σ̄·t, whatever the field does,
// and a walk that reaches the segment's end takes one iteration per collision plus one; it runs
// out only if N ≥ cap for N ~ Poisson(λ). With cap = ⌈λ + 6.5·√λ + 12⌉ that probability is below
// 1e-10 for every λ, approaching the normal 6.5σ tail (4e-11) as λ grows (the exact tail is
// checked in tests/compiler/nullBudget.test.ts). The cost is the walk's own: a long segment at a
// high majorant takes about λ steps, where the field is thin as well as where it is dense.
#define TRACKING_CAP_SIGMAS 6.5
#define TRACKING_CAP_SLACK 12.0
int tracking_cap(float lambda) {
    return int(ceil(lambda + TRACKING_CAP_SIGMAS * sqrt(lambda) + TRACKING_CAP_SLACK));
}

// Seam-1 delta-tracking arm (heterogeneous scattering media): Kutz Algorithm 4 on the
// segment [0, t_max]. Scattered-at-t or transmitted, per-channel weight — the walk
// cannot tell this arm from the analytic one.
MediumSample medium_sample_delta(int med, float sigma_bar, Ray ray, float t_max, vec2 xi) {
    MediumSample ms;
    ms.scattered = false;
    ms.deflected = false;
    ms.eta_scale = 1.0;
    ms.t = t_max;
    ms.weight = SPECTRUM_ONE;
    ms.radiance = SPECTRUM_ZERO;

    Spectrum w = SPECTRUM_ONE;
    float t = 0.0;
    float xi_dist = xi.x;
    float xi_evt = xi.y;
    int cap = tracking_cap(sigma_bar * t_max);
    for (int i = 0; i < cap; i++) {
        t += -log(1.0 - xi_dist) / sigma_bar;
        if (t >= t_max) {                      // transmitted (deviation 3: residual = 1)
            ms.weight = w;
            return ms;
        }
        Point p = ambient_geodesic(ray.origin, ray.direction, t);
        MediumProperties m = scene_medium_properties(med, p, ray.wl);
        Spectrum sigma_n = max(Spectrum(sigma_bar) - (m.sigma_a + m.sigma_s), 0.0);

        // Emission (impl-plan-medium-emission P3): per-tentative-collision track-length
        // collection, PRE-lottery (the final real collision collects too):
        //   E[Σ_i w_i · ε(x_i)/σ̄] = ∫ T·ε ds.  medium_emission() is generated — ε when
        // emissive media exist, the folded constant ZERO otherwise.
        ms.radiance += w * medium_emission(m) / sigma_bar;

        // History-aware average-based probabilities (Eq. 30–33; the history is this
        // tracker's own accumulated w-hat, per Algorithm 4's subpath definition).
        float pa = spectrum_average(m.sigma_a * w);
        float ps = spectrum_average(m.sigma_s * w);
        float pn = spectrum_average(sigma_n * w);
        float c = pa + ps + pn;
        if (c <= 0.0) {                        // w reached exact zero: dead path
            ms.weight = SPECTRUM_ZERO;
            return ms;
        }
        pa /= c; ps /= c; pn /= c;

        if (xi_evt < pa) {
            // Absorption (Alg. 4 line 6): a pure TERMINATOR — deviation 1 (header).
            // Emission was already collected pre-lottery above; collecting Le here
            // as well would double-count the source term.
            ms.weight = SPECTRUM_ZERO;
            return ms;
        } else if (xi_evt < pa + ps) {
            // Real scatter (Alg. 4 line 8): w ⊙ sigma_s / (sigma_bar · P_s).
            ms.scattered = true;
            ms.t = t;
            // The EVENT RAY (impl-plan-grin-media): every scattering arm reports its event's
            // position + incident direction — straight arms trivially, the GRIN arm because
            // a bent event is not recomputable from (origin, dir, t).
            ms.exit_p   = ambient_geodesic(ray.origin, ray.direction, t);
            ms.exit_dir = ray.direction;
            ms.weight = w * m.sigma_s / (sigma_bar * max(ps, 1e-20));
            return ms;
        }
        // Null collision (Alg. 4 line 11): w ⊙ sigma_n / (sigma_bar · P_n); keep flying.
        w *= sigma_n / (sigma_bar * max(pn, 1e-20));
        xi_dist = random();
        xi_evt = random();
    }
    ms.weight = w;                             // cap reached (probability < 1e-10 — tracking_cap)
    return ms;
}

// Seam-1 ratio-tracked pass-through arm (heterogeneous ABSORBING-ONLY media — amended
// D2, the fourth dispatch quadrant): ratio tracking (Novák et al. 2014) of
// exp(-∫ sigma_a), the heterogeneous analog of the deterministic Beer–Lambert arm.
// Always reaches the boundary; the weight is the transmittance estimate. sigma_a here
// is already the EFFECTIVE (D1-clamped) field, so sigma_bar bounds it.
MediumSample medium_sample_ratio_absorb(int med, float sigma_bar, Ray ray, float t_max) {
    MediumSample ms;
    ms.scattered = false;
    ms.deflected = false;
    ms.eta_scale = 1.0;
    ms.t = t_max;
    ms.radiance = SPECTRUM_ZERO;

    Spectrum T = SPECTRUM_ONE;
    float t = 0.0;
    int cap = tracking_cap(sigma_bar * t_max);
    for (int i = 0; i < cap; i++) {
        t += -log(1.0 - random()) / sigma_bar;
        if (t >= t_max) break;
        Point p = ambient_geodesic(ray.origin, ray.direction, t);
        MediumProperties m = scene_medium_properties(med, p, ray.wl);
        // Emission (P3, ratio-arm sibling): collected with the PRE-update T — the
        // weight of collisions prior. E[Σ_i T_i · ε(x_i)/σ̄] = ∫ T·ε ds.
        ms.radiance += T * medium_emission(m) / sigma_bar;
        T *= max(Spectrum(sigma_bar) - m.sigma_a, 0.0) / sigma_bar;
    }
    ms.weight = T;                             // reached t_max (or the cap: probability < 1e-10)
    return ms;
}

// Seam-2 ratio-tracking arm: transmittance over FULL sigma_t (absorption + out-scatter,
// the same shadow convention as the analytic form). NO emission here — shadow rays
// carry transmittance only (the emission integral belongs to the camera path). pbrt-v4 SampleLd verbatim under a
// scalar majorant: T_ray *= T_maj·sigma_n/pdf with pdf = T_maj[0]·sigma_maj[0]
// collapses to T ⊙= sigma_n/sigma_bar (deviation 3). pbrt's Russian-roulette
// termination is transcribed with it: the trigger (max channel < 0.05) is a heuristic,
// the compensation (q = 0.75, survive ⇒ /(1−q)) is exact — unbiased either way.
Spectrum medium_transmittance_ratio(int med, float sigma_bar, Ray ray, float len) {
    Spectrum T = SPECTRUM_ONE;
    float t = 0.0;
    int cap = tracking_cap(sigma_bar * len);
    for (int i = 0; i < cap; i++) {
        t += -log(1.0 - random()) / sigma_bar;
        if (t >= len) return T;
        Point p = ambient_geodesic(ray.origin, ray.direction, t);
        MediumProperties m = scene_medium_properties(med, p, ray.wl);
        T *= max(Spectrum(sigma_bar) - (m.sigma_a + m.sigma_s), 0.0) / sigma_bar;
        float q = 0.75;                        // pbrt's termination prob — compensation below is 1/(1−q)
        if (spectrum_max(T) < 0.05) {
            if (random() < q) return SPECTRUM_ZERO;
            T /= (1.0 - q);
        }
    }
    return T;                                  // cap reached (probability < 1e-10 — tracking_cap)
}
`,Hu=`// grin.glsl — the gradient-index (variable-IOR) region walker (fable-variable-ior.md).
//
// A DEFLECTING medium: instead of the straight scatter/absorb walk, integrate the ray ODE of the
// optical metric n²(x)·δ and hand back the BENT exit ray. NORMATIVE SOURCE (transcribe, don't
// re-derive): Sharma, Kumar & Ghatak 1982, "Tracing rays through graded-index media" (Appl. Opt.
// 21(6)) — state (r, T) with T = n·(unit tangent): dr/dt = T, dT/dt = n·∇n.
//
// INTEGRATOR — velocity Verlet (leapfrog), symplectic. The force n·∇n = ∇(n²/2) depends only on
// POSITION, so the ODE is the Hamiltonian system r'' = ∇Φ with potential Φ = n²/2 (conserved
// energy ½(|T|²−n²) = 0 ⇒ the |T| = n invariant). Verlet is the natural integrator for it: ONE
// force evaluation per step (vs four for RK4), and it PRESERVES the phase-space measure — |T|=n
// stays bounded (RK4 drifts) and etendue/brightness stay honest over long paths.
//
// n(x) is read through \`ior_at\` (NOT MediumProperties — ior is consumed by its GRADIENT, sampled
// at many nearby points; the value-bundle struct is for σ_a/σ_s/ε). ∇n is central finite
// differences of ior_at (the SDF-normal trick). Marches until the ray leaves the medium,
// then returns the bent ray from just INSIDE the wall — the wall's MATERIAL owns the interface
// (impl-plan-grin-interface): 'none' = continuous-n pass-through, dielectric = Snell/Fresnel/TIR
// with the local n(exit_p) via ior_of(region, p). Per-step Beer–Lambert absorption (σ_a, colored,
// value-consumed via scene_medium_properties) + per-step EMISSION collection (impl-plan-grin-media
// batch 1: the E1.5 closed form per step × the (n₀/n)² basic-radiance source factor) + the
// interior L/n² factor. The absorbing walker's path is DETERMINISTIC (xi unused there — only
// Verlet truncation bounded by the adaptive step) up to the long-traversal roulette, which draws
// from the stream only past GRIN_ROUND_STEPS steps; the SCATTERING arm below (batch 2) consumes
// xi for the analytic channel-MIS draw in arc length. t_max IS respected (the near-wall
// straight-transmit guard). Geometry-free interior (§7).
//
// Depends on: ior_at (generated — n(x)), scene_medium_properties (generated — σ_a/σ_s/ε fields),
// random (sampler — the long-traversal roulette),
// medium_emission (generated — the zero-folding ε accessor), ambient_geodesic (core),
// scene_region_at + material_of (generated — the exit test, grin_inside), MediumSample (structs_media), spectrum_exp (core
// math). The step is ADAPTIVE
// (the DS_MAX/DTOL limiters below — strong fields, e.g. black holes) with GRIN_STEP as its smooth-
// field ceiling; analytic ∇n (autodiff the ior formula) is the remaining declared polish.

// LONG TRAVERSALS — Russian roulette in rounds. A traversal of the region is ONE event for
// measurement.maxBounces however many steps it takes (step counts belong to the integrator, not
// the path: taxonomy §4.1). Long and trapped traversals (a Maxwell fisheye orbit, rays circling a
// black hole's photon sphere) are ended by roulette instead: every GRIN_ROUND_STEPS steps the ray
// survives with probability GRIN_ROUND_SURVIVAL and a survivor's weight is divided by it. That is
// unbiased — E[weight] is unchanged — and it may depend on step counts because it only changes
// the noise. Radiance already collected stays on a kill: it belongs to the traversal's prefix,
// which is counted with probability 1. Smooth lenses leave within ~100 steps and never draw.
// GRIN_MAX_ROUNDS is the loop's hard stop, and it is a step limit that CAN decide the picture:
// a traversal reaches it with probability 0.9^199 ≈ 8e-10, but a survivor then carries weight
// 0.9^-199, so the stop drops exactly the contribution of traversals longer than
// GRIN_MAX_ROUNDS·GRIN_ROUND_STEPS steps — the roulette changes the cost of long traversals, not
// what a fixed stop cuts off (taxonomy §4.1, known step limits). How large that contribution is
// for a given lens is not measured.
#ifndef GRIN_ROUND_STEPS
#define GRIN_ROUND_STEPS 512
#endif
#ifndef GRIN_ROUND_SURVIVAL
#define GRIN_ROUND_SURVIVAL 0.9
#endif
#ifndef GRIN_MAX_ROUNDS
#define GRIN_MAX_ROUNDS 200
#endif
#ifndef GRIN_STEP
#define GRIN_STEP 0.02          // Verlet parameter step ceiling (coordinate length ≈ n·h)
#endif
#define GRIN_GRAD_EPS 0.001     // central-difference radius for ∇n (grin_grad_n: the formula contract)
#ifndef GRIN_BISECT_ITERS
#define GRIN_BISECT_ITERS 8     // exit refinement: crossing bracketed to n·h/2^8 before the pull-back
#endif
// GRIN_EXIT_PULLBACK — how far INSIDE the wall the handoff point lands. Keyed to the
// WALKER'S OWN residuals, never to fp (impl-plan-epsilon-discipline; the Aug 12 audit
// killed an fp-relative re-key): the bisection above brackets the crossing only to
// ds/2^GRIN_BISECT_ITERS ≤ GRIN_DS_MAX·(1+GRIN_DTOL/2)/256 ≈ 2.0e-4, and a MARCHED wall
// additionally has its acceptance band (march_epsilon ≤ 5e-4) — the handoff must land
// strictly inside \`med\`, because the walk neither flips current_medium nor re-spawns
// there (pt.ts): an outside landing makes the next call rewind and burn bounces. Must
// also stay BELOW the t_max micro-segment guard (min(n0·GRIN_STEP, GRIN_DS_MAX)) or the
// handoff never terminates. Coupling pinned by tests/components/epsilonCoupling.test.ts.
#ifndef GRIN_EXIT_PULLBACK
#define GRIN_EXIT_PULLBACK 0.002
#endif
// Strong-field limiters + capture (transcribed from the reference odeMarch — PathTracer
// docs/curved-light-blackhole.md; pulled by the Majumdar–Papapetrou demo). With |T| = n a FIXED
// parameter step makes the coordinate jump h·n blow up near a black-hole point (n → ∞ there):
// the ray leaps over the strong field, samples ∇n at garbage points, and diverges — rendering
// as concentric black rings. The per-step h is bounded by two limiters (far from mass neither
// binds and h = GRIN_STEP, so smooth/weak media are unchanged):
#ifndef GRIN_DS_MAX
#define GRIN_DS_MAX 0.05        // max COORDINATE step h·n — caps the |T| = n blow-up near a hole
#endif
#ifndef GRIN_DTOL
#define GRIN_DTOL 0.05          // max change of n per step: h·|∇n| ≤ DTOL (strong-field accuracy)
#endif
#ifndef GRIN_CAPTURE
#define GRIN_CAPTURE 50.0       // n above this = captured (the horizon): for a single MP hole this
#endif                          // is r < M/(√50−1) ≈ M/6 — well inside the photon sphere at r = M,
                                // so terminating there is EXACT for the rendered image. The shadow
                                // is pure dynamics, not drawn geometry. Inert for weak fields
                                // (Luneburg peaks at √2).

float grin_n(int med, vec3 p, Wavelengths wl) {
    return max(ior_at(med, p, wl), 1e-3);   // fp-safety floor (physical n ≥ 1)
}

// ∇n by central differences of radius GRIN_GRAD_EPS. THE FORMULA CONTRACT: a deflecting
// medium's ior formula must be finite and smooth within about GRIN_GRAD_EPS outside its region.
// The stencil reaches there whenever the walker evaluates the force near a wall — at every
// traversal's entry point (a spawn margin inside: fp-scale on analytic and mesh walls), and at
// interior steps that land near the exit — and ior_at evaluates the formula there, not the
// neighboring region's index.
// A kink or clamp at the wall itself would bias the first half-kick of every traversal.
vec3 grin_grad_n(int med, vec3 p, Wavelengths wl) {
    vec2 e = vec2(GRIN_GRAD_EPS, 0.0);
    return vec3(
        grin_n(med, p + e.xyy, wl) - grin_n(med, p - e.xyy, wl),
        grin_n(med, p + e.yxy, wl) - grin_n(med, p - e.yxy, wl),
        grin_n(med, p + e.yyx, wl) - grin_n(med, p - e.yyx, wl)
    ) / (2.0 * GRIN_GRAD_EPS);
}

// Is p still inside this walker's medium? \`med\` is a MATERIAL id — the dispatcher passes the
// material, and ior_at / scene_medium_properties take the same id — so the exit test asks
// the material at p, via material_of. (Until Sep 25 2026 it compared scene_region_at's REGION
// id with \`med\` directly, which is right only when the two numberings coincide: in every GRIN
// demo the lens was region 1 AND material 1, but in the six-plane furnaces it is region 6 and
// material 1 or 2, so the walker "left" at its first step, rewound outside, re-entered, and
// burned the bounce budget — those lenses rendered black.) Leaving the MEDIUM rather than the
// region is also the physically right exit: a wall between two regions of the same material
// has the same n(p) on both sides, so walking through it changes nothing; and an ambient GRIN
// medium (region −1) is handled by the same test.
bool grin_inside(int med, vec3 p) {
    return material_of(scene_region_at(p)) == med;
}

// The conservative force F(r) = n·∇n = ∇(n²/2) — position-only (the Verlet enabler).
vec3 grin_force(int med, vec3 r, Wavelengths wl) {
    return grin_n(med, r, wl) * grin_grad_n(med, r, wl);
}

// Interior basic-radiance factor (impl-plan-grin-interface): along a curved ray in varying n,
// L/n² is invariant, so camera-path throughput over the interior carries (n_in/n_out)² — the
// continuous twin of the dielectric's η² line. |T| = n is carried by the integrator, so the
// factor is free — and |T|, not a fresh ior_at(p), is the RIGHT n here: Verlet exactly
// conserves a nearby "shadow" Hamiltonian, whose index along the computed trajectory is |T|,
// so ratios of |T| are consistent with the ray actually traced. (Sep 25 2026, measured:
// evaluating n exactly at the exit/event points instead biased grin-furnace-scatter +0.25%,
// 0.40101 ± 0.00002 over salts; the |T| form reads 0.4000.) Mirrored into ms.eta_scale so the §7.2 RR metric divides the compression
// back out (exactly the surface transmission site's bookkeeping). Books close: enter (1/n_A)²
// · interior (n_A/n_B)² · exit (n_B/1)² = 1 for a lossless region — and under the continuous
// n→1 wall contract the factor is 1, so 'none'-wall scenes are unchanged.
void grin_finish(inout MediumSample ms, float n_in, float n_out, Spectrum absorb) {
    float er = n_out / n_in;              // n_in floored by grin_n; n_out = |T| > 0
    ms.weight    = absorb / (er * er);
    ms.eta_scale = er * er;
}

// The long-traversal roulette (header): at each round boundary, survive with probability
// GRIN_ROUND_SURVIVAL; a survivor's weight is divided by it, accumulated in \`comp\`. Step 0 is
// not a boundary.
bool grin_round_survives(int step_index, inout float comp) {
    if (step_index == 0 || step_index % GRIN_ROUND_STEPS != 0) return true;
    if (random() >= GRIN_ROUND_SURVIVAL) return false;
    comp /= GRIN_ROUND_SURVIVAL;
    return true;
}

// A traversal that ends inside the region with nothing coming back: captured by a black-hole
// point (nothing returns from beyond it), stopped by the long-traversal roulette, or at the hard
// stop. Zero weight, not deflected; ms.radiance keeps what the traversal collected before it
// ended (glowing gas in front of a hole stays visible). The walk's throughput goes to zero.
MediumSample grin_no_return(MediumSample ms, float t_max) {
    ms.scattered = false;
    ms.deflected = false;
    ms.eta_scale = 1.0;
    ms.t = t_max;
    ms.weight = SPECTRUM_ZERO;
    return ms;
}

// Seam-1 GRIN arm: integrate the ray ODE from ray.origin/direction until the ray leaves region
// \`med\`; return the bent ray from just INSIDE the wall (deflected outcome). The wall interaction
// is NOT subsumed (impl-plan-grin-interface): the walk spawns the exit ray, the next iteration's
// scene_intersect hits the boundary from inside, and the wall's MATERIAL decides the interface —
// 'none' pass-through (continuous n, v1) or dielectric Snell/Fresnel/TIR with the local n at the
// exit point (ior_of(region, p) = this medium's formula). The walker walks; the wall decides.
MediumSample medium_sample_grin(int med, Ray ray, float t_max, vec2 xi) {
    MediumSample ms;
    ms.scattered = false;
    ms.radiance = SPECTRUM_ZERO;

    float n0 = grin_n(med, ray.origin, ray.wl);

    // THE t_max GUARD: the straight-line boundary (scene_intersect's hit.t) is within one step
    // — fly straight instead of relaunching the walker on a sub-resolution segment (this is
    // what terminates the near-wall handoff: the previous deflected return parked the ray
    // GRIN_EXIT_PULLBACK inside the wall). Deflection below one step is below the integrator's
    // resolution anyway — declared, consistent truncation. Transmitted outcome: the walk falls
    // through to the surface hit and the wall material fires there. Emission over the
    // micro-segment rides the E1.5 closed form (n change is sub-resolution — factor 1).
    if (t_max <= min(n0 * GRIN_STEP, GRIN_DS_MAX)) {
        MediumProperties mg = scene_medium_properties(med, ray.origin, ray.wl);
        ms.deflected = false;
        ms.eta_scale = 1.0;
        ms.t = t_max;
        ms.weight = spectrum_exp(-mg.sigma_a * t_max);
        ms.radiance = medium_emission(mg) * medium_absorption_integral(mg.sigma_a, t_max);
        return ms;
    }

    ms.deflected = true;
    ms.t = 0.0;

    vec3 r = ray.origin;
    vec3 T = n0 * ray.direction;               // T = n·(unit tangent) at the actual entry index
    vec3 F = grin_force(med, r, ray.wl);               // carried across steps — velocity Verlet reuses it
    Spectrum absorb = SPECTRUM_ONE;                // transmittance so far along the bent path
    float round_comp = 1.0;                         // the roulette's survivor compensation

    for (int i = 0; i < GRIN_MAX_ROUNDS * GRIN_ROUND_STEPS; i++) {
        if (!grin_round_survives(i, round_comp)) return grin_no_return(ms, t_max);

        // n from the carried |T| = n invariant (exact at entry, symplectically bounded after) —
        // the limiters and the capture test need no extra field evaluation.
        float n = length(T);

        // CAPTURE (black-hole horizon): the ray has essentially reached the singular point —
        // nothing returns from BEYOND it, so what remains is exactly the radiance already
        // collected along the sightline (ms.radiance — glowing gas in front of the hole
        // stays visible; the plunge itself contributes zero). A deterministic zero-weight
        // terminator: the walk's throughput goes to zero and roulette reaps the path.
        if (n > GRIN_CAPTURE) return grin_no_return(ms, t_max);

        // The adaptive step: h·n ≤ DS_MAX (coordinate cap) and h·|∇n| ≤ DTOL (field-change
        // cap, |∇n| = |F|/n). Far from mass neither binds and h = GRIN_STEP.
        float h = min(GRIN_STEP, GRIN_DS_MAX / n);
        h = min(h, GRIN_DTOL * n / max(length(F), 1e-6));

        // Velocity Verlet for r'' = F(r): half-kick → drift → half-kick.
        vec3 T_half = T + 0.5 * h * F;
        vec3 r_next = r + h * T_half;

        // Exit: the drift crossed out of the region (geometry-free interior ⇒ leaving \`med\` is
        // the only boundary). Bisect the drift segment for the crossing, then PULL BACK
        // GRIN_EXIT_PULLBACK along the drift so the returned point sits strictly INSIDE the
        // wall (above the bisection residual AND a marched wall's acceptance band — see the
        // define) with the exit hit at t ≈ GRIN_EXIT_PULLBACK in ALL geometries including
        // grazing (the pull-back is along the RAY, so the wall-hit distance is
        // angle-independent to first order). The exit direction is the drift
        // tangent T_half — deliberately NOT the second half-kick, which would evaluate ∇n
        // beyond the GRIN_GRAD_EPS band outside the region, where authored formulas need not
        // be finite (the contract at grin_grad_n). Absorption/emission
        // charge only the traveled fraction of the step.
        if (!grin_inside(med, r_next)) {
            float lo = 0.0, hi = 1.0;
            for (int j = 0; j < GRIN_BISECT_ITERS; j++) {
                float mid = 0.5 * (lo + hi);
                if (grin_inside(med, r + (mid * h) * T_half)) lo = mid; else hi = mid;
            }
            float n_exit  = length(T_half);
            float t_cross = hi * h * n_exit;                       // world distance from r to the crossing
            float t_exit  = t_cross - GRIN_EXIT_PULLBACK;          // may rewind past r at grazing — by design
            MediumProperties me = scene_medium_properties(med, r, ray.wl);
            float ds_exit = max(t_exit, 0.0);
            Spectrum tre = spectrum_exp(-me.sigma_a * ds_exit);
            ms.radiance += round_comp * absorb * ((n0 * n0) / (n * n)) * medium_emission(me) * medium_absorption_integral(me.sigma_a, ds_exit);
            absorb *= tre;
            ms.exit_dir = normalize(T_half);
            ms.exit_p   = r + t_exit * ms.exit_dir;
            grin_finish(ms, n0, n_exit, round_comp * absorb);
            return ms;
        }

        // Source and attenuation over ds = |T_half|·h, including exact vacuum.
        // The source integral telescopes for constant coefficients at constant n.
        // Radiance emitted at index n reaches the segment start scaled by (n₀/n)².
        MediumProperties mp = scene_medium_properties(med, r, ray.wl);
        float ds = length(T_half) * h;
        Spectrum step_tr = spectrum_exp(-mp.sigma_a * ds);
        ms.radiance += round_comp * absorb * ((n0 * n0) / (n * n)) * medium_emission(mp) * medium_absorption_integral(mp.sigma_a, ds);
        absorb *= step_tr;

        vec3 F_next = grin_force(med, r_next, ray.wl);   // THE one force evaluation per step (reused next)
        T = T_half + 0.5 * h * F_next;
        r = r_next;
        F = F_next;
    }

    // The hard stop: drops traversals longer than GRIN_MAX_ROUNDS rounds (header).
    return grin_no_return(ms, t_max);
}

// Seam-1 GRIN SCATTERING arm (impl-plan-grin-media batch 2): the analytic arm's channel-MIS
// (fable-volumetric-component §4, pbrt-v3 uniform channel selection) transcribed to ARC LENGTH.
// For CONSTANT σ_t (Validator-guaranteed on a scattering deflecting medium) free flight along
// the bent path obeys the same exponential law in arc length, so the draw happens UP FRONT and
// the Verlet walk just finds where the sampled arc lands: a scatter event inside the region
// (the EVENT RAY — drift point + tangent — rides exit_p/exit_dir; a bent event is not
// recomputable from (origin, dir, t)), or the wall first (the survive weight at the DISCOVERED
// exit arc — the same measure split with t_max discovered rather than passed). Every outcome
// carries the interior (n₀/n)² basic-radiance factor with its eta_scale mirror. No emission
// here (σ_s + ε on a deflecting medium is Validator-rejected — the declared cut).
MediumSample medium_sample_grin_scatter(int med, Ray ray, float t_max, vec2 xi) {
    MediumSample ms;
    ms.scattered = false;
    ms.radiance = SPECTRUM_ZERO;

    MediumProperties m0 = scene_medium_properties(med, ray.origin, ray.wl);
    Spectrum sigma_t = m0.sigma_a + m0.sigma_s;       // constant over the region (Validator)
    float n0 = grin_n(med, ray.origin, ray.wl);

    // Channel-MIS draw, up front: uniform channel, exponential target arc s*.
    int   c  = spectrum_sample_channel(xi.x);
    float sc = sigma_t[c];
    // A zero-rate channel has no finite collision. Its placeholder arc is never
    // consumed by either event branch, including when xi.y is exactly zero.
    float s_star = sc > 0.0 ? -log(1.0 - xi.y) / sc : 0.0;

    // t_max guard (the near-wall handoff terminator, as in the deterministic arm): resolve
    // the analytic decision directly on the straight micro-segment.
    if (t_max <= min(n0 * GRIN_STEP, GRIN_DS_MAX)) {
        ms.deflected = false;
        ms.eta_scale = 1.0;
        if (sc > 0.0 && s_star < t_max) {
            Spectrum tr  = spectrum_exp(-sigma_t * s_star);
            float    pdf = spectrum_average(sigma_t * tr);
            ms.scattered = true;
            ms.t         = s_star;
            ms.exit_p    = ambient_geodesic(ray.origin, ray.direction, s_star);
            ms.exit_dir  = ray.direction;
            ms.weight    = m0.sigma_s * tr / max(pdf, 1e-20);
        } else {
            Spectrum tr  = spectrum_exp(-sigma_t * t_max);
            float    pdf = spectrum_average(tr);
            ms.t         = t_max;
            ms.weight    = tr / max(pdf, 1e-20);
        }
        return ms;
    }

    ms.deflected = true;   // default outcome: carried to the wall (overwritten on scatter/capture)
    ms.t = 0.0;

    vec3 r = ray.origin;
    vec3 T = n0 * ray.direction;
    vec3 F = grin_force(med, r, ray.wl);
    float s_acc = 0.0;                                 // accumulated arc length
    float round_comp = 1.0;                            // the roulette's survivor compensation

    for (int i = 0; i < GRIN_MAX_ROUNDS * GRIN_ROUND_STEPS; i++) {
        if (!grin_round_survives(i, round_comp)) return grin_no_return(ms, t_max);
        float n = length(T);
        if (n > GRIN_CAPTURE) return grin_no_return(ms, t_max);   // horizon: nothing returns, event or not
        float h = min(GRIN_STEP, GRIN_DS_MAX / n);
        h = min(h, GRIN_DTOL * n / max(length(F), 1e-6));

        vec3 T_half = T + 0.5 * h * F;
        vec3 r_next = r + h * T_half;
        float n_half = length(T_half);
        float ds = n_half * h;                         // this step's coordinate arc length

        // Does the wall cross this drift? (Needed to order event-vs-wall along the step.)
        float ds_wall = ds + 1.0;                      // sentinel: no crossing in this step
        float hi = 1.0;
        if (!grin_inside(med, r_next)) {
            float lo = 0.0;
            for (int j = 0; j < GRIN_BISECT_ITERS; j++) {
                float mid = 0.5 * (lo + hi);
                if (grin_inside(med, r + (mid * h) * T_half)) lo = mid; else hi = mid;
            }
            ds_wall = hi * ds;
        }

        // The tentative event lands in this step AND before the wall → scatter.
        float ds_event = s_star - s_acc;
        if (sc > 0.0 && ds_event <= ds && ds_event <= ds_wall) {
            Spectrum tr  = spectrum_exp(-sigma_t * s_star);
            float    pdf = spectrum_average(sigma_t * tr);
            float er = n_half / n0;
            ms.scattered = true;
            ms.deflected = false;
            ms.t         = s_star;
            ms.exit_dir  = normalize(T_half);
            ms.exit_p    = r + ds_event * ms.exit_dir;
            ms.weight    = round_comp * m0.sigma_s * tr / (max(pdf, 1e-20) * er * er);
            ms.eta_scale = er * er;
            return ms;
        }

        // The wall comes first → survive-to-boundary handoff (pull-back as in the
        // deterministic arm). Transmittance is charged to the HANDOFF point (the pulled-back
        // micro-segment is re-charged by the guard next iteration); the pdf is the true
        // probability of the branch taken — P(s* past the wall). The ε-order mismatch is
        // the same declared class as the straight micro-segment truncation.
        if (ds_wall <= ds) {
            float t_exit = ds_wall - GRIN_EXIT_PULLBACK;
            float er = n_half / n0;
            Spectrum tr  = spectrum_exp(-sigma_t * (s_acc + max(t_exit, 0.0)));
            float    pdf = spectrum_average(spectrum_exp(-sigma_t * (s_acc + ds_wall)));
            ms.exit_dir  = normalize(T_half);
            ms.exit_p    = r + t_exit * ms.exit_dir;
            ms.weight    = round_comp * tr / (max(pdf, 1e-20) * er * er);
            ms.eta_scale = er * er;
            return ms;
        }

        s_acc += ds;
        vec3 F_next = grin_force(med, r_next, ray.wl);
        T = T_half + 0.5 * h * F_next;
        r = r_next;
        F = F_next;
    }

    // The hard stop: drops traversals longer than GRIN_MAX_ROUNDS rounds (header).
    return grin_no_return(ms, t_max);
}
`;function Wu(e){return e==="none"?!1:H[e]?.capabilities.nonDeltaLobes}function gs(e){return e.filter(t=>t.model!=="none")}function Vu(e){return Bt(e.values[Ne])}function Xu(e){const t=Wn(e.program.materials.models.map(w=>{const E=H[w];return E!==void 0?Ra(E):[]})),n={wl:"wl",color:e.program.measurement.color},i=new Map;for(const w of e.materials){const E=w.model==="none"?[]:H[w.model]?.derived??[];E.length>0&&i.set(w.id,E.map($=>Ku(w,$,n)))}const r=[{origin:"generated:material-lookup",source:Yu(e.materials,t,i,n)}];for(const w of e.program.materials.models)r.push({origin:`components/materials/${w}/${w}.glsl`,source:ka(w).glsl});const{surfaceEval:a,surfacePdf:s}=e.program.materials;r.push({origin:"generated:interaction-dispatch",source:dh(e.materials,a,s,e.program.materials.emissionCones??[])}),e.program.materials.albedo&&r.push({origin:"generated:albedo-dispatch",source:ch(e.materials)}),a&&r.push({origin:"generated:nondelta-guard",source:Qu(e.materials)}),e.program.materials.twoSidedShading&&r.push({origin:"generated:two-sided-guard",source:Zu(e.materials)}),r.push({origin:"generated:emissive-table",source:Ju(e.materials)});const o=e.program.media,l=o.scatteringArms,u=o.shadowWalker,c=Wn(o.models.map(w=>at[w]?.properties??[])),d=o.nullInterfaces||o.shadowWalker,h=rt[e.program.measurement.color],m=new Map;for(const w of e.materials){if(w.medium===null)continue;const E=o.scatteringMedia.includes(w.id);Nt(w.medium,E)&&m.set(w.id,oh(w,h))}if(o.present){if(r.push({origin:"generated:media-tables",source:eh(e.materials,d)}),r.push({origin:"generated:medium-properties",source:th(e.materials,e.program.media.models,c,o.emission,h,n)}),o.deflecting&&r.push({origin:"generated:ior-at",source:ih(e.materials,n.color)}),(l||u)&&r.push({origin:"components/transport/volume/analytic/analytic.glsl",source:Gu}),(o.deflecting||e.materials.some(w=>w.medium!==null&&Ke(w.medium)&&!Ie(w.medium)&&!Nt(w.medium,o.scatteringMedia.includes(w.id))))&&r.push({origin:"components/transport/volume/analytic/emission.glsl",source:ju}),(o.heterogeneousArms||o.deflecting)&&r.push({origin:"generated:medium-emission",source:["Spectrum medium_emission(MediumProperties m) {",o.emission?"    return m.emission;   // volume emission coefficient ε (P1)":"    return SPECTRUM_ZERO;   // no emissive media in this program — folds out","}"].join(`
`)}),o.heterogeneousArms&&r.push({origin:"components/transport/volume/delta_tracking/delta_tracking.glsl",source:Uu}),l){for(const w of e.program.media.models)r.push({origin:`components/volume_scattering/${w}/${w}.glsl`,source:at[w].glsl});r.push({origin:"generated:medium-dispatch",source:nh(e.program.media.models,o.mediumEval,o.mediumPdf)})}o.deflecting&&r.push({origin:"components/transport/volume/grin/grin.glsl",source:Hu}),r.push({origin:"generated:medium-sample",source:rh(e,m)}),o.weightedAbsorptionArms&&r.push({origin:"generated:medium-survival",source:ah(e)}),u&&r.push({origin:"generated:medium-transmittance",source:lh(e.materials,e.program.media.scatteringMedia,m)})}const p=[],g={},x=new Set;for(const w of e.materials){const E=w.model==="none"?[]:H[w.model]?.properties??[];for(const $ of E)Oe(w.values[$.source],$.glslType==="Spectrum"?"vec3":"float",Ge($.role)?"color":"float",p,g,x,$.source===Ne,e.program.measurement.color,$.role);if(w.medium!==null){Oe(w.medium.sigma_a,"vec3","color",p,g,x,!0),Oe(w.medium.sigma_s,"vec3","color",p,g,x,!0),o.emission&&Oe(w.medium.emission,"vec3","color",p,g,x,!0),o.deflecting&&w.medium.ior!==void 0&&Oe(w.medium.ior,"float","float",p,g,x);const $=o.models.includes(w.medium.model)?at[w.medium.model]?.properties??[]:[];for(const P of $)Oe(w.medium.values[P.source],P.glslType==="Spectrum"?"vec3":"float",Ge(P.role)?"color":"float",p,g,x)}}for(const w of m.values())w.uniform&&p.push(w.uniform);for(const w of i.values())for(const E of w)E.uniform&&p.push(E.uniform);const v=[{name:"scene_material_properties",signature:"MaterialProperties scene_material_properties(int id, vec3 p, vec2 uv, int element, Wavelengths wl)"},{name:"interaction_surface_sample",signature:"InteractionSample interaction_surface_sample(int mat, Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u)"},{name:"interaction_surface_emission",signature:"Spectrum interaction_surface_emission(int mat, Direction wo, Hit hit, MaterialProperties mp)"},{name:"material_is_emissive",signature:"bool material_is_emissive(int mat)"}];a&&v.push({name:"interaction_surface_eval",signature:"Spectrum interaction_surface_eval(int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp)"},{name:"material_has_nondelta_lobes",signature:"bool material_has_nondelta_lobes(int mat)"}),s&&v.push({name:"interaction_surface_pdf",signature:"float interaction_surface_pdf(int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp)"}),e.program.materials.twoSidedShading&&v.push({name:"material_two_sided",signature:"bool material_two_sided(int mat)"}),e.program.materials.albedo&&v.push({name:"material_albedo",signature:"Spectrum material_albedo(int mat, Hit hit, MaterialProperties mp)"});const b=[];o.present&&(b.push("scene_medium_properties"),v.push({name:"material_has_medium",signature:"bool material_has_medium(int mat)"},{name:"scene_medium_properties",signature:"MediumProperties scene_medium_properties(int mat, vec3 p, Wavelengths wl)"},{name:"medium_sample",signature:"MediumSample medium_sample(int med, Ray ray, float t_max, vec2 xi)"}),o.deflecting&&(v.push({name:"ior_at",signature:"float ior_at(int med, vec3 p, Wavelengths wl)"}),b.push("ior_at","scene_region_at","material_of")),d&&v.push({name:"is_null_interface",signature:"bool is_null_interface(int mat)"}),u&&v.push({name:"medium_transmittance",signature:"Spectrum medium_transmittance(int med, Ray ray, float len)"}),l&&(v.push({name:"interaction_medium_sample",signature:"InteractionSample interaction_medium_sample(Direction wo, MediumProperties mp, vec2 xi)"}),o.mediumEval&&v.push({name:"interaction_medium_eval",signature:"Spectrum interaction_medium_eval(Direction wi, Direction wo, MediumProperties mp)"}),o.mediumPdf&&v.push({name:"interaction_medium_pdf",signature:"float interaction_medium_pdf(Direction wi, Direction wo, MediumProperties mp)"}),o.weightedAbsorptionArms&&v.push({name:"medium_survival",signature:"Spectrum medium_survival(int med, Point p, Wavelengths wl)"})));const y=[];return e.instanceBatches.some(w=>w.attributeRows!==void 0)&&(y.push({name:"u_data_records",source:"extern:data_records"}),b.push("data_texel1d")),{...fe("materials"),blocks:r,uniforms:p,parameters:g,textures:y,provides:v,requires:b}}function gi(e,t,n={}){const i={};for(const r of t){const a=e.values[r];i[r]=U(a)?n[a.param]??a.default:a}return i}function Ku(e,t,n){const i=s=>t.glslType==="Spectrum"?Le(s,t.role,n):null,r=t.inputs.map(s=>e.values[s]).filter(s=>U(s)).map(s=>s.param);if(r.length===0){const s=t.fn(gi(e,t.inputs));return{name:t.name,expr:i(s)??G(s)}}const a=`u_${t.name}_${e.id}`;return{name:t.name,expr:i(st(a))??a,uniform:{name:a,type:t.glslType==="Spectrum"?"vec3":"float",parameterPath:r[0],parameterPaths:r,default:t.fn(gi(e,t.inputs)),compute:s=>t.fn(gi(e,t.inputs,s))}}}function Yu(e,t,n,i){const r=[];r.push("// Generated material properties lookup — assignments follow the models' schemas (§3.4):"),r.push("// a material sets exactly the fields its model reads, nothing else. `p` (shading point)"),r.push("// and `uv` (surface chart, fable-imagery P2) are the coordinates an expression row may"),r.push("// reference; `element` = Hit.element (the owner's sub-element) — read only by ATTRIBUTE rows."),r.push("MaterialProperties scene_material_properties(int id, vec3 p, vec2 uv, int element, Wavelengths wl) {"),r.push("    MaterialProperties props;"),r.push("    props.wl = wl;");for(const s of t)r.push(`    props.${s.name} = ${cs(s,i)};`);let a=0;for(const s of e){const o=(s.model==="none"?[]:H[s.model]?.properties??[]).filter(u=>u.storage==="field"),l=[];for(const u of o){const c=s.values[u.source],d=`        props.${u.name}`;if(u.name==="emission"&&!Bt(c))continue;const h=u.glslType==="Spectrum"?ne:G,m=Ge(u.role)?Le(c,u.role,{...i,instance:"element"}):ri(c,h,{instance:"element"});l.push(`${d} = ${m};`)}for(const u of n.get(s.id)??[])l.push(`        props.${u.name} = ${u.expr};`);l.length!==0&&(r.push(`    ${a===0?"if":"else if"} (id == ${s.id}) {`),r.push(...l),r.push("    }"),a++)}return r.push("    return props;"),r.push("}"),r.join(`
`)}function Qu(e){const t=e.filter(i=>Wu(i.model)===!1).map(i=>i.id),n=["// Generated NEE guard: pure-delta materials skip the shadow ray (eval ≡ 0)"];return n.push("bool material_has_nondelta_lobes(int mat) {"),t.length===0?n.push("    return true;"):t.length===e.length?n.push("    return false;"):(n.push(`    if (${t.map(i=>`mat == ${i}`).join(" || ")}) return false;`),n.push("    return true;")),n.push("}"),n.join(`
`)}function Zu(e){const t=e.filter(i=>Aa(i.model)).map(i=>i.id),n=["// Generated support fact: which materials can be lit from BELOW the shading normal","// (fable-rough-dielectric §3.1) — the light tree's horizon cull disarms at these.","bool material_two_sided(int mat) {"];return t.length===0?n.push("    return false;"):t.length===e.length?n.push("    return true;"):n.push(`    return ${t.map(i=>`mat == ${i}`).join(" || ")};`),n.push("}"),n.join(`
`)}function Ju(e){const t=e.filter(i=>i.model!=="none"&&(H[i.model]?.capabilities.emissive??!1)&&Vu(i)).map(i=>i.id),n=["// Generated emission gate: fetch/dispatch emission only where it can exist"];return n.push("bool material_is_emissive(int mat) {"),t.length===0?n.push("    return false;"):t.length===e.length?n.push("    return true;"):n.push(`    return ${t.map(i=>`mat == ${i}`).join(" || ")};`),n.push("}"),n.join(`
`)}function eh(e,t){const n=["// Generated media capability tables (§3.5/§3.6)"];if(t){const r=e.filter(a=>a.model==="none").map(a=>a.id);n.push("bool is_null_interface(int mat) {"),n.push(r.length===0?"    return false;":`    return ${r.map(a=>`mat == ${a}`).join(" || ")};`),n.push("}")}const i=e.filter(r=>r.medium!==null).map(r=>r.id);return n.push("bool material_has_medium(int mat) {"),n.push(i.length===0?"    return false;":`    return ${i.map(r=>`mat == ${r}`).join(" || ")};`),n.push("}"),n.join(`
`)}function gn(e,t,n){const i=Ge(ga(t));return ri(e,n,{exprFormat:r=>{if(i)return`max(vec3(${r.source}), 0.0)`;throw new Error(`materials: medium.${t} cannot be a GLSL expression (only sigma_a/sigma_s may vary spatially)`)}})}function th(e,t,n,i,r,a){const s=e.filter(u=>u.medium!==null),o=t.length>0,l=["// Generated medium-properties lookup (§3.5; heterogeneous media read p)"];l.push("MediumProperties scene_medium_properties(int mat, vec3 p, Wavelengths wl) {"),l.push("    MediumProperties m;"),l.push("    m.wl = wl;"),l.push("    m.sigma_a = SPECTRUM_ZERO;"),l.push("    m.sigma_s = SPECTRUM_ZERO;"),i&&l.push("    m.emission = SPECTRUM_ZERO;");for(const u of n)l.push(`    m.${u.name} = ${cs(u,a)};`);o&&l.push("    m.model = 0;");for(let u=0;u<s.length;u++){const c=s[u],d=c.medium,h=u===0?"if":"else if";if(l.push(`    ${h} (mat == ${c.id}) {   // '${c.name}'`),l.push(`        vec3 sigma_a = ${gn(d.sigma_a,"sigma_a",ne)};`),l.push(`        vec3 sigma_s = ${gn(d.sigma_s,"sigma_s",ne)};`),i&&Ke(d)&&l.push(`        vec3 emission = ${gn(d.emission,"emission",ne)};`),qt(d)&&!Ie(d)){const m=d.majorant===void 0?void 0:r.mediumBound(d.majorant).ceiling;if(m===void 0)throw new Error(`materials: medium of '${c.name}' has expression coefficients but no majorant`);l.push("        vec3 sigma_t = sigma_a + sigma_s;"),l.push("        float sigma_max = max(sigma_t.x, max(sigma_t.y, sigma_t.z));"),l.push(`        float sigma_scale = sigma_max > ${G(m)} ? ${G(m)} / sigma_max : 1.0;`),l.push("        sigma_a *= sigma_scale;"),l.push("        sigma_s *= sigma_scale;"),i&&Ke(d)&&l.push("        emission *= sigma_scale;")}l.push(`        m.sigma_a = ${Le(st("sigma_a"),qe.medium.sigma_a,a)};`),l.push(`        m.sigma_s = ${Le(st("sigma_s"),qe.medium.sigma_s,a)};`),i&&Ke(d)&&l.push(`        m.emission = ${Le(st("emission"),qe.medium.emission,a)};`);for(const m of n){const p=d.values[m.source];if(p===void 0)continue;const g=Ge(m.role)?Le(p,m.role,a):gn(p,m.name,G);l.push(`        m.${m.name} = ${g};`)}o&&l.push(`        m.model = ${t.indexOf(d.model)};   // '${d.model}'`),l.push("    }")}return l.push("    return m;"),l.push("}"),l.join(`
`)}function nh(e,t,n){const i=a=>{const s=[];for(let o=0;o<e.length-1;o++)s.push(`    if (mp.model == ${o}) return ${a(e[o])};`);return s.push(`    return ${a(e[e.length-1])};`),s},r=["// Generated volume-scattering dispatch (interaction_medium_* over mp.model)"];return r.push("InteractionSample interaction_medium_sample(Direction wo, MediumProperties mp, vec2 xi) {"),r.push(...i(a=>`${a}_sample(wo, mp, xi)`)),r.push("}"),t&&(r.push("Spectrum interaction_medium_eval(Direction wi, Direction wo, MediumProperties mp) {"),r.push(...i(a=>`${a}_eval(wi, wo, mp)`)),r.push("}")),n&&(r.push("float interaction_medium_pdf(Direction wi, Direction wo, MediumProperties mp) {"),r.push(...i(a=>`${a}_pdf(wi, wo, mp)`)),r.push("}")),r.join(`
`)}function ih(e,t){const n=e.filter(r=>r.medium!==null&&r.medium.ior!==void 0),i=["// Generated IOR accessor (fable-variable-ior; consumed by ∇n, so NOT a MediumProperties field)"];return i.push("float ior_at(int med, vec3 p, Wavelengths wl) {"),n.forEach((r,a)=>{const s=a===0?"if":"else if";i.push(`    ${s} (med == ${r.id}) return ${sn(r.medium.ior,t)};   // '${r.name}'`)}),i.push("    return 1.0;   // vacuum / non-deflecting"),i.push("}"),i.join(`
`)}function rh(e,t){const n=e.materials.filter(s=>s.medium!==null),i=e.program.media.scatteringMedia,r=["// Generated volumetric-component dispatch (seam 1, fable-volumetric-component §2)"];r.push("MediumSample medium_sample(int med, Ray ray, float t_max, vec2 xi) {"),r.push("    MediumSample ms;"),r.push("    ms.scattered = false;"),r.push("    ms.deflected = false;   // every arm assigns it (structs_media rule) — this ms serves the inline arms + fallthrough"),r.push("    ms.eta_scale = 1.0;     // ditto (impl-plan-grin-interface): only the GRIN arm folds an η² factor"),r.push("    ms.t = t_max;"),r.push("    ms.weight = SPECTRUM_ONE;"),r.push("    ms.radiance = SPECTRUM_ZERO;");const a=e.program.media.emission;for(const s of n){const o=s.medium;if(Ie(o)){const u=i.includes(s.id);r.push(`    if (med == ${s.id}) return ${u?"medium_sample_grin_scatter":"medium_sample_grin"}(${s.id}, ray, t_max, xi);   // '${s.name}' — variable-IOR (GRIN, ${u?"scattering":"deterministic"})`);continue}const l=i.includes(s.id);if(Nt(o,l)){const u=t.get(s.id).expr;r.push(`    if (med == ${s.id}) {   // '${s.name}' — tracking arms, ${l?"scattering (delta tracking)":"absorbing-only (ratio-tracked pass-through)"}`),r.push(l?`        return medium_sample_delta(${s.id}, ${u}, ray, t_max, xi);`:`        return medium_sample_ratio_absorb(${s.id}, ${u}, ray, t_max);`)}else r.push(`    if (med == ${s.id}) {   // '${s.name}' — ${l?"scattering (analytic channel-MIS)":"absorbing-only (deterministic)"}`),l?r.push(`        return medium_sample_analytic(scene_medium_properties(${s.id}, ray.origin, ray.wl), ray, t_max, xi);`):(r.push(`        MediumProperties m = scene_medium_properties(${s.id}, ray.origin, ray.wl);`),a&&Ke(o)?(r.push("        ms.weight = spectrum_exp(-m.sigma_a * t_max);"),r.push("        ms.radiance = m.emission * medium_absorption_integral(m.sigma_a, t_max);")):r.push("        ms.weight = spectrum_exp(-m.sigma_a * t_max);"));r.push("    }")}return r.push("    return ms;"),r.push("}"),r.join(`
`)}function ah(e){const t=e.program.media.scatteringMedia,n=["// Generated interior survival (docs/fable-subsurface.md §6): the physical continuation","// probability of a scattering collision — σ_s/σ_t on the WEIGHTED arms, 1 where the","// tracking lottery already settled absorption. No clamp: this is a probability by","// construction, unlike the event weight it replaced.","Spectrum medium_survival(int med, Point p, Wavelengths wl) {"];for(const i of e.materials){if(i.medium===null)continue;const r=t.includes(i.id);fa(i.medium,r)&&(n.push(`    if (med == ${i.id}) {   // '${i.name}' — weighted absorption`),n.push(`        MediumProperties m = scene_medium_properties(${i.id}, p, wl);`),n.push("        return m.sigma_s / max(m.sigma_s + m.sigma_a, Spectrum(1e-9));"),n.push("    }"))}return n.push("    return SPECTRUM_ONE;   // tracking arms + non-scattering media: nothing owed"),n.push("}"),n.join(`
`)}function sh(e,t={}){const n=a=>{if(U(a)){const s=t[a.param]??a.default;return typeof s=="number"?[s,s,s]:s??[0,0,0]}return a},i=n(e.sigma_a),r=n(e.sigma_s);return Math.max(1e-6,...i.map((a,s)=>a+r[s]))}function oh(e,t){const n=e.medium;if(qt(n)){if(n.majorant===void 0)throw new Error(`materials: medium of '${e.name}' has expression coefficients but no majorant`);return{expr:G(t.mediumBound(n.majorant).majorant)}}const i=[n.sigma_a,n.sigma_s].filter(s=>U(s)).map(s=>s.param),r=(s={})=>t.mediumBound(sh(n,s)).majorant;if(i.length===0)return{expr:G(r())};const a=`u_majorant_${e.id}`;return{expr:a,uniform:{name:a,type:"float",parameterPath:i[0],parameterPaths:i,default:r(),compute:r}}}function lh(e,t,n){const i=e.filter(a=>a.medium!==null),r=["// Generated volumetric-component dispatch (seam 2, fable-volumetric-component §2)"];r.push("Spectrum medium_transmittance(int med, Ray ray, float len) {");for(const a of i){if(Ie(a.medium)){r.push(`    if (med == ${a.id}) return SPECTRUM_ZERO;   // '${a.name}' — deflecting (GRIN): opaque to shadow rays`);continue}const s=ht(a.medium)&&!t.includes(a.id);if(qt(a.medium)){const o=n.get(a.id).expr;r.push(`    if (med == ${a.id}) {   // '${a.name}' — heterogeneous (ratio tracking${s?", σ_a only: scattering ignored":""})`),r.push(s?`        return medium_sample_ratio_absorb(${a.id}, ${o}, ray, len).weight;`:`        return medium_transmittance_ratio(${a.id}, ${o}, ray, len);`)}else s?(r.push(`    if (med == ${a.id}) {   // '${a.name}' — σ_a only: scattering ignored`),r.push(`        return spectrum_exp(-scene_medium_properties(${a.id}, ray.origin, ray.wl).sigma_a * len);`)):(r.push(`    if (med == ${a.id}) {   // '${a.name}'`),r.push(`        return medium_transmittance_analytic(scene_medium_properties(${a.id}, ray.origin, ray.wl), len);`));r.push("    }")}return r.push("    return SPECTRUM_ONE;"),r.push("}"),r.join(`
`)}function ch(e){const t=gs(e),n=[],i=new Map;for(const s of t)i.has(s.model)||(i.set(s.model,[]),n.push(s.model)),i.get(s.model).push(s.id);const r=s=>{const o=ka(s).albedo;return`clamp(${"row"in o?`mp.${o.row}`:`${o.fn}(hit, mp)`}, 0.0, 1.0)`},a=["Spectrum material_albedo(int mat, Hit hit, MaterialProperties mp) {"];if(n.length===0)a.push("    return SPECTRUM_ZERO;   // no surface materials: nothing for a path to reach");else{const s=n[n.length-1];for(const o of n)o!==s&&a.push(`    if (${i.get(o).map(l=>`mat == ${l}`).join(" || ")}) return ${r(o)};`);a.push(`    return ${r(s)};`)}return a.push("}"),a.join(`
`)}function dh(e,t,n,i){const r=gs(e),a=[],s=new Map;for(const d of r)s.has(d.model)||(s.set(d.model,[]),a.push(d.model)),s.get(d.model).push(d.id);const o=a[a.length-1],l=[{name:"sample",ret:"InteractionSample",params:"int mat, Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u",args:"wo, hit, mp, uc, u",zero:"InteractionSample s; s.wi = wo; s.weight = SPECTRUM_ZERO; s.pdf = 0.0; s.flags = 0u; return s;"},...t?[{name:"eval",ret:"Spectrum",params:"int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp",args:"wi, wo, hit, mp",zero:"return SPECTRUM_ZERO;"}]:[],...n?[{name:"pdf",ret:"float",params:"int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp",args:"wi, wo, hit, mp",zero:"return 0.0;"}]:[],{name:"emission",ret:"Spectrum",params:"int mat, Direction wo, Hit hit, MaterialProperties mp",args:"wo, hit, mp",zero:"return SPECTRUM_ZERO;"}],u=["// Generated surface-interaction dispatch (§3.3)"],c=new Map(r.map(d=>[d.id,d.model]));for(const d of l){if(u.push(`${d.ret} interaction_surface_${d.name}(${d.params}) {`),a.length===0)u.push(`    ${d.zero}`);else{if(d.name==="emission")for(const h of i){const m=c.get(h.materialId);m!==void 0&&u.push(`    if (mat == ${h.materialId}) return ${m}_emission(${d.args}) * step(${G(h.cosDivergence)}, dot(wo, ${ne(h.direction)}));`)}for(const h of a){if(h===o)continue;const m=s.get(h).map(p=>`mat == ${p}`).join(" || ");u.push(`    if (${m}) return ${h}_${d.name}(${d.args});`)}u.push(`    return ${o}_${d.name}(${d.args});`)}u.push("}")}return u.join(`
`)}const uh=`// Shadow transmittance — opaque specialization (§6.3, revised per docs/trace-loop-contract.md).
// Provides: shadow_transmittance(). Depends on: scene_intersect_any() (intersection),
//           Ray/Spectrum (structs), SPECTRUM_ZERO/ONE (math).
//
// The contract returns a Spectrum: the per-channel fraction of light surviving the shadow ray.
// This is the OPAQUE specialization the compiler emits when the scene has no media —
// transmittance is exactly 0 (blocked) or 1 (clear), the boolean occlusion test behind the
// spectral contract. When media exist the compiler emits the segment-walking form instead
// (reference-implementations §4); the NEE call site never changes. The caller passes the shadow
// Ray (origin escaped off the surface, direction aimed at the light point) and the LIGHT POINT
// (the destination); the far bound is its distance minus SHADOW_BACKOFF (core math —
// angle-amplified requirement, see its comment) so the light's own surface is not seen as an
// occluder. \`crossings_left\` (the path's remaining null-crossing budget) is unused: without
// media there are no null interfaces to cross.

Spectrum shadow_transmittance(Ray shadow_ray, Point light_p, int crossings_left) {
    float maxDist = length(light_p - shadow_ray.origin) - SHADOW_BACKOFF;
    return scene_intersect_any(shadow_ray, maxDist) ? SPECTRUM_ZERO : SPECTRUM_ONE;
}
`,hh=`// Shadow transmittance — media form (§6.3; emitted INSTEAD of shadow_opaque when the scene
// has media + NEE; the NEE call sites never change). Segment-walk by RE-SPAWN
// (impl-plan-media deviation 1: the reference's t-windowed scene_intersect_from predates the
// trace-loop contract — same segments, pinned signatures only).
// Per segment: closed-form Beer–Lambert over full σ_t via medium_transmittance (generated,
// seam 2). Null interfaces pass; EVERYTHING else — opaque and dielectric alike — blocks
// (§6.3 v1 policy; transparent shadows are §10.2). Depends on: scene_intersect/scene_region_at
// (intersection), material_of, material_has_medium/is_null_interface/medium_transmittance
// (materials), ray_spawn (core), ambient_direction_to (ambient).
//
// CROSSING BUDGET (measurement.maxNullCrossings): the shadow ray is the last segment of a path,
// and the measurement keeps paths with at most MAX_NULL_CROSSINGS null crossings in total.
// \`crossings_left\` is what the path has not spent (shadow_crossings_left in the walk); a shadow
// ray that would need more returns ZERO, exactly as the walk ends a BSDF path at the same total.
// That makes the loop bound the measurement, not a safety limit: every estimator drops the
// same paths.
//
// The stop bound is the LIGHT POINT, not a scalar distance (trace-loop-contract: a shadow ray
// is defined by its destination). Each segment re-derives the SHADOW_BACKOFF against the
// FIXED light_p — pbrt's SpawnRayTo discipline — so the back-off can never be eroded by the
// ray_spawn offsets that accumulate across null-interface crossings (a decremented distance
// would drift by one spawn offset per crossing until the area light's own surface blocked the
// shadow ray). (length() is Euclidean; a geodesic-distance ambient helper is the curved-space
// follow-up, like the straight-ray march itself.) Each re-spawn also RE-AIMS the ray at light_p:
// the new origin sits h.eps past the boundary, and a ray that kept its direction would run
// parallel to the segment it should test, shifted by that offset (one offset more per crossing),
// and at a slant would meet the light's own surface before the back-off.

Spectrum shadow_transmittance(Ray shadow_ray, Point light_p, int crossings_left) {
    Spectrum T = SPECTRUM_ONE;
    // Starting medium recovered from the §4.4 containment oracle — self-contained
    // (works from surface points and medium event points alike).
    int medium = scene_region_at(shadow_ray.origin);
    Ray seg_ray = shadow_ray;

    // One iteration per segment; \`crossed\` = null interfaces behind this segment's origin.
    for (int crossed = 0; crossed <= crossings_left; crossed++) {
        // Distance to the light re-derived from the fixed target — drift-free by construction.
        float remaining = length(light_p - seg_ray.origin) - SHADOW_BACKOFF;
        // ARRIVED, never a negative segment (rider, impl-plan-epsilon-discipline): a medium
        // EVENT origin is unfloored and can sit within the back-off of the light; a negative
        // remaining fed medium_transmittance an exp(+σ·|len|) — energy amplified, a firefly.
        if (remaining <= 0.0) return T;
        Hit h;
        bool hit_boundary = scene_intersect(seg_ray, h) && h.t < remaining;
        float seg_len = hit_boundary ? h.t : remaining;

        int med_mat = material_of(medium);
        if (material_has_medium(med_mat)) {
            T *= medium_transmittance(med_mat, seg_ray, seg_len);
        }

        if (!hit_boundary) return T;                              // reached the light
        if (!is_null_interface(material_of(h.region_owner))) {
            return SPECTRUM_ZERO;                                 // opaque or dielectric: blocked (§6.3 v1)
        }
        medium = h.region_to;                                     // pass through the null interface
        seg_ray = ray_spawn(h, seg_ray.direction);                // far side by sign(dir·n)
        seg_ray.direction = ambient_direction_to(seg_ray.origin, light_p);   // re-aimed at the light point
    }
    return SPECTRUM_ZERO;   // one more crossing than the path's budget: outside the measured set
}
`,mh=`// components/accel/light_tree/light_tree.glsl — the light tree's importance measure
// (fable-light-bvh §3.2). Ray-walk support lives here per the accel family rule
// (build shared-in-family, queries live with their domains); the WALKS themselves are
// generated by the lighting feature (baked bases), calling this one static function
// from BOTH the pick walk and the pmf walk — the adjacency discipline's shared core.
//
// v1.5 importance (fable-light-bvh §3.2 — the measured horizon upgrade; the probe
// showed 54–59% of selection mass wasted on below-horizon lights in cloud scenes):
//   q.n = 0:  I = Φ / d̂²                        (media; no orientation claim)
//   q.n ≠ 0:  I = Φ · cos(max(0, θi − θu)) / d̂²  (one-sided horizon term)
// with d̂² = max(d², (diag/2)², ε). θi = angle(n, direction to the cluster center);
// θu subtends the cluster's bounding sphere — the conservative "a light could sit
// anywhere in the box" allowance (Conty–Kulla; pbrt's cosSubClamped identity, sqrt
// only, no trig). A cluster is culled (importance 0) ONLY when its ENTIRE bounding
// sphere lies below the tangent plane — at a HEMISPHERE-support receiver every such
// light contributes exactly zero, so the cull is variance-only. THAT CLAIM IS THE
// QUERY'S: q.two_sided (fable-rough-dielectric §3.3) says the receiver's BSDF support
// is the whole sphere (rough glass), and then the cull is NOT licensed — it disarms
// and the shaping goes sign-agnostic. The registry-wide contract test pins the
// pairing, so a future sphere-support model cannot forget to say so.
// Inside the bounding sphere the orientation claim is meaningless → normal-free
// (pbrt's inside-the-bounds convention). The orientation-CONE term (θ_o/θ_e) stays
// deliberately absent — provably vacuous for sphere/point emitters.
// The d² clamp is Conty–Kulla's near-field rule in the dimensionally consistent
// SQUARED form — pbrt's book text compares d² to a LENGTH; we transcribe the math,
// not the typo. ε floors the degenerate case (p at a point light's own position).

float light_tree_importance(vec3 bmin, vec3 bmax, float phi, LightQuery q) {
    vec3 c = 0.5 * (bmin + bmax);
    vec3 e = bmax - bmin;
    vec3 d = c - q.p;
    float d2raw = dot(d, d);
    float diag2 = 0.25 * dot(e, e);
    float base = phi / max(d2raw, max(diag2, 1e-8));
    if (dot(q.n, q.n) < 0.5) return base;      // no orientation information
    // EXACT box-below-horizon cull (deviation from pbrt's sphere-cone-only test,
    // found by the half-space vitest): max over the box's corners of (x − p)·n is
    // dot(n, far − p) with \`far\` the per-axis sign-selected corner. The cull is exact PER
    // BOX but NOT hereditary: a parent's far corner can lie in neither child's box (a
    // "phantom corner"), so a parent can pass while both children fail and the descent dies
    // with pdf 0. Variance only — the trail pmf reports the true probability — measured at
    // ~5% of selection mass on random clouds of 1000–5000 lights (Sep 25 2026 audit); the
    // fix is a child-box lookahead.
    vec3 far_c = mix(bmin, bmax, step(vec3(0.0), q.n));
    float h = dot(q.n, far_c - q.p);           // EXACT max of n·(x−p) over the box
    if (q.two_sided) {
        // Sphere support: the receiver scatters light arriving from EITHER side, so the
        // relevant quantity is max|n·(x−p)| over the box. The opposite extreme is the
        // same sign-selected corner for −n, which is the box's mirror partner of far_c —
        // no second mix needed. h_two ≥ 0 always (if every corner is below, the mirror
        // term is positive), so a two-sided query can never cull: bias-free by
        // construction, and h_two/dmax stays a valid lower bound on best-case |cos|.
        vec3 near_c = bmin + bmax - far_c;
        h = max(h, -dot(q.n, near_c - q.p));
    } else if (h <= 0.0) {
        return 0.0;
    }
    // Best-case-cosine shaping from the SAME corner machinery (the v1.5.1 refinement —
    // the sphere-based cos(θi−θu) was axis-anisotropic: every axis-aligned box straddles
    // a tilted horizon plane, so diagonal-facing receivers got mushy selection — the
    // measured "diamond"). max cosθ over the box ≤ min(1, h/dmin) with dmin the exact
    // point-to-box distance: direction-exact in BOTH factors, continuous with the cull
    // at h = 0 (no defensive floor needed — only the cull produces zero), and p inside
    // the box gives dmin = 0 → full weight (the no-claim case), all in fewer ops than
    // the trig chain it replaces.
    // Two direction-exact estimates, composed: the CENTER cosine discriminates
    // mostly-above from mostly-below among straddling boxes (it goes negative for the
    // latter — exactly what the saturating best-case bound cannot see), and the
    // corner lower bound h/dmax (> 0 whenever the cull passes: the best light in the
    // box is at least this frontal) floors it so survivors stay reachable. Both are
    // corner/center quantities — no sphere, no axis bias.
    float cos_c = dot(q.n, d) * inversesqrt(max(d2raw, 1e-12));
    if (q.two_sided) cos_c = abs(cos_c);       // frontal from either side (same discriminator)
    vec3 dmx = max(q.p - bmin, bmax - q.p);
    float lo = h * inversesqrt(max(dot(dmx, dmx), 1e-12));
    return base * min(1.0, max(cos_c, lo));
}
`;function ph(e){if(e.program.estimator.lighting===null)return fe("lighting");const t=[],n={},i=[],r={},a=e.program.environmentSamplable;if(e.program.environmentSelectionLive){const b=e.program.estimator.lighting.envSelectWeight;if(b!==void 0)i.push({name:"u_envSelectProb",type:"float",parameterPath:"env.selectProb",default:b}),r["env.selectProb"]={type:"float",default:b,range:[.05,.95],name:"Env select P",group:"Environment",triggersReset:!0};else{const y=yh(e);i.push({name:"u_envSelectProb",type:"float",parameterPath:y[0],parameterPaths:y,default:Fr(e,{}),compute:w=>Fr(e,w)})}}e.program.media.shadowWalker?t.push({origin:"components/transport/shadow/media/media.glsl",source:hh}):t.push({origin:"components/transport/shadow/opaque/opaque.glsl",source:uh});const s=e.program.estimator.lighting.selection,o=s==="bvh"?e.lightTree?.instanceLights??[]:[],l=s==="bvh"&&(e.lights.length>0||o.length>0);if(l&&e.lightTree===void 0)throw new Error("lighting: lightSelection 'bvh' but the plan carries no lightTree slot (roster ineligible — Validator should have rejected)");const u=o.map(b=>{const y=e.instanceBatches.find(P=>P.ordinal===b.ordinal);if(y===void 0)throw new Error(`lighting: instanceLights ordinal ${b.ordinal} has no planned batch`);const w=e.materials[y.materialId],E=w?.values[Ne];if(!Array.isArray(E)&&ge(E)===void 0&&!Zi(E))throw new Error(`lighting: batch ${b.ordinal} light arm needs a constant radiometric form or attribute emission (eligibility should have guaranteed it)`);const $=H[w.model].properties.find(P=>P.source===Ne);return{base:b.base,count:b.count,region:y.index,placementsBase:y.slot.placementsBase,le:(Array.isArray(E),E),leRole:$.role}}),c=Object.keys(Y).filter(b=>e.lights.some(y=>y.kind===b)||b==="sphere"&&u.length>0);c.length>0&&t.push({origin:"generated:light-structs",source:["// Generated light structs (rows are the single source — A1)",...c.map(b=>{const y=Y[b],w=b[0].toUpperCase()+b.slice(1)+"Light";return ls(w,[...y.params,...y.derivedFields??[]])})].join(`
`)});for(const b of c)t.push({origin:`components/lights/${b}/${b}.glsl`,source:Y[b].glsl});const d=l?Jn(e.lights.map(b=>b.kind)):null;e.lights.length>0&&!l&&t.push({origin:"generated:light-accessors",source:_h(e.lights,e.program.measurement.color)}),l&&d!==null&&e.lightTree!==void 0&&(t.push({origin:"components/accel/light_tree/light_tree.glsl",source:mh}),e.lights.length>0&&t.push({origin:"generated:light-table-loaders",source:Sh(d,e.lightTree,e.program.spectrumKinds,e.program.measurement.color)}),t.push({origin:"generated:light-tree-walks",source:Th(e.lightTree)}));const h=l?[]:vi(e.lights,s),m=e.program.emitters.driven;if(m){const b=new Set;for(const y of e.lights)if(y.regionId===void 0)for(const[w,E]of Object.entries(y.values)){const $=Y[y.kind]?.params.find(q=>q.name===w),P=($?.shape??"vec3")==="vec3";Oe(E,P?"vec3":"float",P?"color":"float",i,r,b,P,e.program.measurement.color,$?.role)}if(e.lights.length>1){const y=_s(e.lights),w=e.lights.length;i.push({name:"u_light_selpdf",type:"float[]",arrayLength:w,parameterPath:y[0],parameterPaths:y,default:h,compute:E=>vi(e.lights,s,E)}),i.push({name:"u_light_cdf",type:"float[]",arrayLength:w,parameterPath:y[0],parameterPaths:y,default:Ni(h),compute:E=>Ni(vi(e.lights,s,E))})}}t.push({origin:"generated:light-sampling",source:l&&d!==null&&e.lightTree!==void 0?Rh(d,e.lightTree,e.program.environmentSelectionLive,u,e.lights.filter(b=>b.mesh!==void 0),e.program.measurement.color):wh(e.lights,h,a,e.program.environmentSelectionLive,m)}),e.program.estimator.mediumLightSampling==="equiangular"&&t.push({origin:"generated:lighting-query-delta",source:gh(e.lights,h,m,e.program.measurement.color)});const p=e.lights.filter(b=>b.regionId!==void 0);e.program.emitters.samplable&&(t.push({origin:"generated:light-of",source:fh(p,u)}),e.program.emitters.lightingPdf&&t.push({origin:"generated:lighting-pdf",source:l&&d!==null&&e.lightTree!==void 0?kh(d,e.lightTree,e.program.environmentSelectionLive,u,e.program.measurement.color):xh(e.lights,h,e.program.environmentSelectionLive,m)}));const g=[{name:"lighting_sample",signature:"LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl)"},{name:"shadow_transmittance",signature:"Spectrum shadow_transmittance(Ray shadow_ray, Point light_p, int crossings_left)"}];e.program.emitters.samplable&&g.push({name:"light_of",signature:"int light_of(int region, int element)"}),e.program.emitters.lightingPdf&&g.push({name:"lighting_pdf",signature:"float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit)"}),e.program.estimator.mediumLightSampling==="equiangular"&&g.push({name:"lighting_query_delta",signature:"float lighting_query_delta(float uc, out Point pos, out Spectrum intensity, Wavelengths wl)"});const x=[],v=[];return e.lights.some(b=>b.mesh!==void 0)&&(v.push({name:"u_data_indices",source:"extern:data_indices"},{name:"u_data_vertices",source:"extern:data_vertices"},{name:"u_data_records",source:"extern:data_records"}),x.push("data_texel1d")),l&&(v.push({name:"u_data_nodes",source:"extern:data_nodes"},{name:"u_data_records",source:"extern:data_records"}),x.push("data_texel1d")),a&&x.push("environment_sample"),e.program.environmentPdf&&x.push("environment_pdf"),e.program.media.shadowWalker?x.push("scene_intersect","material_of","material_has_medium","is_null_interface","medium_transmittance"):x.push("scene_intersect_any"),{...fe("lighting"),blocks:t,defines:n,uniforms:i,parameters:r,textures:v,provides:g,requires:x}}function fh(e,t){const n=["// Generated (region, element) -> samplable-light table (§6.2 + fable-light-bvh §7;"];n.push("// -1 = path-only or non-emitter; element indexes batch instances, ignored elsewhere)"),n.push("int light_of(int region, int element) {");for(const i of e)n.push(`    if (region == ${i.regionId}) return ${i.id};`);for(const i of t)n.push(`    if (region == ${i.region}) return ${i.base} + element;   // batch instances (record order = element)`);return n.push("    return -1;"),n.push("}"),n.join(`
`)}function gh(e,t,n,i){const r=["// Generated delta-light query (equiangular placement): position + intensity + select pdf.","float lighting_query_delta(float uc, out Point pos, out Spectrum intensity, Wavelengths wl) {"],a=Ji(t,n&&e.length>1),s=(o,l)=>{const u=Ot(o).deltaQuery,c=Ot(o).params.find(h=>h.name===u.intensityRow),d=Le(o.values[u.intensityRow],c.role,{wl:"wl",color:i});return[`pos = ${ne(o.values[u.positionRow])};`,`intensity = ${d};`,`return ${a.selpdf(l)};`]};if(e.length===1)r.push(...s(e[0],0).map(o=>`    ${o}`));else for(let o=0;o<e.length;o++)o<e.length-1?r.push(`    if (uc < ${a.cdf(o)}) { ${s(e[o],o).join(" ")} }`):r.push(`    ${s(e[o],o).join(" ")}`);return r.push("}"),r.join(`
`)}function ai(e,t={}){const n={};for(const i of Y[e.kind].params){const r=e.values[i.name];n[i.name]=i.role!==void 0?zi(r,t):r}return n}function vs(e,t={}){const n=Y[e.kind];return n!==void 0?n.power(ai(e,t),e.powerCtx):1e-8}function Ot(e){const t=Y[e.kind];if(t===void 0)throw new Error(`lighting: unsupported light kind '${e.kind}' (Validator should have rejected it)`);return t}function _s(e){return[...new Set(e.flatMap(t=>Object.values(t.values).flatMap(qi)))]}function Ni(e){const t=[];let n=0;for(const i of e)n+=i,t.push(n);return t}function Ji(e,t){const n=Ni(e);return{cdf:i=>t?`u_light_cdf[${i}]`:G(n[i]),selpdf:i=>t?`u_light_selpdf[${i}]`:G(e[i])}}function Vn(e,t){return`light_get_${e.id}(${t})`}function vh(e,t){const n=Ot(e),i=n.kind[0].toUpperCase()+n.kind.slice(1)+"Light",r=n.params.map(s=>{const o=s.shape==="number"?G:ne;return s.role!==void 0?Le(e.values[s.name],s.role,{wl:"wl",color:t}):ri(e.values[s.name],o)}),a=(n.derivedCtorFields?.(ai(e))??[]).map(s=>Array.isArray(s)?ne(s):G(s));return`${i}(${[...r,...a].join(", ")})`}function _h(e,t){const n=["// Generated light accessors (§6.1) — constants baked inline, driven read u_"];for(const i of e){const r=Ot(i),a=r.kind[0].toUpperCase()+r.kind.slice(1)+"Light";n.push(`${a} light_get_${i.id}(Wavelengths wl) { return ${vh(i,t)}; }`)}return n.join(`
`)}function vn(e,t){if(e.mesh!==void 0){const n=e.mesh;return`mesh_light_sample(${Vn(e,"wl")}, u_data_indices, u_data_vertices, u_data_records, ${n.tbase}, ${n.wposBase}, ${n.cdfBase}, ${n.triCount}, q.p, ${t})`}return`${Ot(e).kind}_light_sample(${Vn(e,"wl")}, q.p, ${t})`}function bh(e){let t=1;const n=(i,r)=>{let a=0,s=0;for(const o of r){const l=i[o.name];l===void 0||typeof l=="object"&&!Array.isArray(l)||(o.kind==="point"&&Array.isArray(l)&&(a=Math.max(a,Math.hypot(l[0],l[1],l[2]))),o.kind==="length"&&(s+=Array.isArray(l)?Math.max(...l):l))}t=Math.max(t,a+s)};for(const i of e.objects)n(i.parameters,se[i.type]?.params??[]);for(const i of e.lights)n(ai(i),Y[i.kind]?.params??[]);return t}function Fr(e,t={}){const n=c=>Math.min(.99,Math.max(.01,c)),i=e.program.estimator.lighting;if(i===null)return .5;if(i.selection==="uniform")return n(1/(e.lights.length+1));if(i.selection==="bvh")return .5;const r=e.program.environment,a=t["env.intensity"]??(r.type!=="none"?r.intensity:1);let s=1;if(r.type==="constant"){const c=zi(r.color,t);s=(c[0]+c[1]+c[2])/3}else if(r.type==="image"||r.type==="procedural"){const c=e.program.estimator.envSampler.chart,d=t["env.totalWeight"],h=t[c==="octahedral"?"env.sizeOct":"env.size"];if(d!==void 0&&h!==void 0&&h[0]>0&&h[1]>0){const[m,p]=h;s=c==="octahedral"?d/(m*p):d*Math.PI/(2*m*p)}}const o=bh(e),l=4*Math.PI*Math.PI*o*o*s*a,u=e.lights.reduce((c,d)=>c+vs(d,t),0);return n(l/Math.max(l+u,1e-20))}function yh(e){const t=e.program.environment,n=new Set(["env.intensity"]);if(t.type==="constant")for(const i of qi(t.color))n.add(i);else(t.type==="image"||t.type==="procedural")&&(n.add("env.totalWeight"),n.add(e.program.estimator.envSampler.chart==="octahedral"?"env.sizeOct":"env.size"));for(const i of _s(e.lights))n.add(i);return[...n]}function vi(e,t,n={}){if(e.length===0)return[];const i=e.map(a=>t==="uniform"?1:vs(a,n)),r=i.reduce((a,s)=>a+s,0);return i.map(a=>a/r)}function wh(e,t,n,i,r){const a=["// Generated light selection dispatcher (§6.1)"];if(e.length===0)return n?(a.push("LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {"),a.push("    return environment_sample(q.p, xi, wl);"),a.push("}"),a.join(`
`)):(a.push("LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {"),a.push("    LightSample ls; ls.pdf = 0.0; return ls;"),a.push("}"),a.join(`
`));const s=i?"lighting_sample_finite":"lighting_sample";if(a.push(`LightSample ${s}(LightQuery q, vec2 xi, Wavelengths wl) {`),a.push("    LightSample ls;"),e.length===1)a.push(`    ls = ${vn(e[0],"xi")};`),a.push("    ls.light_id = 0;");else{const o=Ji(t,r&&e.length>1);a.push("    int light_id; float select_pdf; float xr;");for(let c=0;c<e.length-1;c++){const d=c===0?"if":"else if",h=c===0?"0.0":o.cdf(c-1);a.push(`    ${d} (xi.x < ${o.cdf(c)}) { light_id = ${c}; select_pdf = ${o.selpdf(c)}; xr = (xi.x - ${h}) / ${o.selpdf(c)}; }`)}const l=e.length-1,u=o.cdf(l-1);a.push(`    else { light_id = ${l}; select_pdf = ${o.selpdf(l)}; xr = (xi.x - ${u}) / ${o.selpdf(l)}; }`),a.push("    vec2 light_xi = vec2(clamp(xr, 0.0, 0.9999999), xi.y);");for(let c=0;c<e.length;c++)c===0?a.push(`    if (light_id == ${c}) ls = ${vn(e[c],"light_xi")};`):c<e.length-1?a.push(`    else if (light_id == ${c}) ls = ${vn(e[c],"light_xi")};`):a.push(`    else ls = ${vn(e[c],"light_xi")};`);a.push("    ls.light_id = light_id;"),a.push("    ls.pdf *= select_pdf;")}return a.push("    return ls;"),a.push("}"),i&&(a.push(""),a.push("// Two-stage selection (env-as-light D3): stage 0 picks env vs the finite set;"),a.push("// pdfs scale by the SAME uniform on both sides (and in lighting_pdf and the"),a.push("// miss-MIS weight) — the byte-match invariant extends across the stage."),a.push("LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {"),a.push("    if (xi.x < u_envSelectProb) {"),a.push("        vec2 env_xi = vec2(clamp(xi.x / u_envSelectProb, 0.0, 0.9999999), xi.y);"),a.push("        LightSample ls = environment_sample(q.p, env_xi, wl);"),a.push("        ls.pdf *= u_envSelectProb;"),a.push("        return ls;"),a.push("    }"),a.push("    float finite_x = clamp((xi.x - u_envSelectProb) / (1.0 - u_envSelectProb), 0.0, 0.9999999);"),a.push("    LightSample ls = lighting_sample_finite(q, vec2(finite_x, xi.y), wl);"),a.push("    ls.pdf *= (1.0 - u_envSelectProb);"),a.push("    return ls;"),a.push("}")),a.join(`
`)}function xh(e,t,n,i){const r=["// Generated MIS pdf query (§6.1) — must mirror lighting_sample exactly"],a=n?" * (1.0 - u_envSelectProb)":"",s=Ji(t,i&&e.length>1);r.push("float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit) {");for(let o=0;o<e.length;o++){const l=e[o];if(l.regionId===void 0)continue;const u=Ot(l);if(u.delta)continue;const d=(e.length===1?"1.0":s.selpdf(o))+a;if(l.mesh!==void 0){r.push(`    if (light_id == ${l.id}) return ${d} * mesh_light_pdf(${Vn(l,"light_hit.wl")}, q.p, light_hit.p, light_hit.ng, wi);`);continue}r.push(`    if (light_id == ${l.id}) return ${d} * ${u.kind}_light_pdf(${Vn(l,"light_hit.wl")}, q.p, light_hit.p, wi);`)}return r.push("    return 0.0;"),r.push("}"),r.join(`
`)}function bs(e,t,n,i){const r=Le(e.le,e.leRole,{wl:n,color:i,instance:`(${t})`});return{fetch:`vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${e.placementsBase} + (${t}))), 0);`,ctor:`SphereLight(rec.xyz, rec.w, ${r})`}}function Br(e){return e[0].toUpperCase()+e.slice(1)+"Light"}function _n(e){return`t${e>>2}.${"xyzw"[e&3]}`}function Eh(e,t){if(!t)return _n(e);const n=e&3;return n===0?`t${e>>2}.xyz`:n===1?`t${e>>2}.yzw`:`vec3(${_n(e)}, ${_n(e+1)}, ${_n(e+2)})`}function Sh(e,t,n,i){const r=["// Generated light-table row loaders (fable-light-bvh §4) — mirror packLightTable"],a=n.map(ha).filter(s=>s.packed!==void 0);for(const s of e.kinds){const o=Y[s],l=[...o.params.map(m=>({vec3:m.shape==="vec3",role:m.role})),...(o.derivedFields??[]).map(m=>({vec3:m.shape==="vec3",role:void 0}))],u=l.reduce((m,p)=>m+(p.vec3?3:1),0),c=Math.ceil(u/4);r.push(`${Br(s)} ${s}_light_row(int li, Wavelengths wl) {`),r.push(`    int rb = ${t.tableBase} + li * ${t.strideTexels} + 1;`);for(let m=0;m<c;m++)r.push(`    vec4 t${m} = texelFetch(u_data_records, data_texel1d(uint(rb + ${m})), 0);`);a.length>0&&r.push("    vec4 emissionHeader = texelFetch(u_data_records, data_texel1d(uint(rb - 1)), 0);");let d=0;const h=l.map(m=>{const p=Eh(d,m.vec3);if(d+=m.vec3?3:1,m.role===void 0)return p;const g=Le(st(p),m.role,{wl:"wl",color:i});return m.role!=="emission"?g:a.reduceRight((x,v)=>`(int(emissionHeader.y) == ${v.packed.code} ? ${v.packed.read("emissionHeader","wl")} : ${x})`,g)});r.push(`    return ${Br(s)}(${h.join(", ")});`),r.push("}")}return r.join(`
`)}function Th(e){const t=e.treeBase,n=["        int L = ni + 1;","        int R = int(n1.w);",`        vec4 l0 = texelFetch(u_data_nodes, data_texel1d(uint(${t} + 2 * L)), 0);`,`        vec4 l1 = texelFetch(u_data_nodes, data_texel1d(uint(${t} + 2 * L + 1)), 0);`,`        vec4 r0 = texelFetch(u_data_nodes, data_texel1d(uint(${t} + 2 * R)), 0);`,`        vec4 r1 = texelFetch(u_data_nodes, data_texel1d(uint(${t} + 2 * R + 1)), 0);`,"        float iw_l = light_tree_importance(l0.xyz, l1.xyz, l0.w, q);","        float iw_r = light_tree_importance(r0.xyz, r1.xyz, r0.w, q);","        float isum = iw_l + iw_r;"];return["// Generated light-tree walk pair (fable-light-bvh §3.3) — adjacent by construction.","float random();   // ambient RNG (sampler family) — forward-declared, order-independent","","// Stochastic descent: importance-weighted child choice, product pmf out.","int light_tree_pick(LightQuery q, float xi, out float pmf) {","    pmf = 1.0;","    int ni = 0;",`    vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${t} + 1)), 0);`,"    for (int lvl = 0; lvl < 48; lvl++) {","        if (n1.w < 0.0) break;",...n,"        if (isum <= 0.0) { pmf = 0.0; return -1; }","        float p_l = iw_l / isum;","        if (xi < p_l) { pmf *= p_l; ni = L; n1 = l1; }","        else { pmf *= (1.0 - p_l); ni = R; n1 = r1; }","        xi = random();","    }","    return int(-n1.w - 1.0);","}","","// MIS pmf: replay the light's stored bit trail (two u24 halves, LSB-first),","// with the STORED query — the exact context the sampler drew from.","float light_tree_pmf(LightQuery q, int light_index) {",`    vec4 trail = texelFetch(u_data_records, data_texel1d(uint(${e.trailsBase} + light_index)), 0);`,"    uint tw = uint(trail.x);","    float pmf = 1.0;","    int ni = 0;",`    vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${t} + 1)), 0);`,"    for (int lvl = 0; lvl < 48; lvl++) {","        if (n1.w < 0.0) break;","        if (lvl == 24) tw = uint(trail.y);",...n,"        if (isum <= 0.0) return 0.0;","        float p_l = iw_l / isum;","        if ((tw & 1u) == 0u) { pmf *= p_l; ni = L; n1 = l1; }","        else { pmf *= (1.0 - p_l); ni = R; n1 = r1; }","        tw >>= 1u;","    }","    return pmf;","}"].join(`
`)}function ys(e){return`int(texelFetch(u_data_records, data_texel1d(uint(${e.tableBase} + light_id * ${e.strideTexels})), 0).x)`}function Rh(e,t,n,i,r,a){const s=n?"lighting_sample_finite":"lighting_sample",o=t.registryCount,l=["// Generated light selection dispatcher (fable-light-bvh §3/§7): tree descent over"];l.push("// the GLOBAL index space — [0, R) table-resident registry lights, then per-batch"),l.push("// instance windows whose placement records ARE the sphere-light rows."),l.push(`LightSample ${s}(LightQuery q, vec2 xi, Wavelengths wl) {`),l.push("    LightSample ls;"),l.push("    float select_pdf;"),l.push("    int light_id = light_tree_pick(q, xi.x, select_pdf);"),l.push("    if (light_id < 0) { ls.pdf = 0.0; return ls; }   // dead descent: unbiased zero-contribution event"),l.push("    vec2 light_xi = vec2(random(), xi.y);");let u=!1;o>0&&(l.push(`    if (light_id < ${o}) {`),l.push(`        int kind = ${ys(t)};`),e.kinds.forEach((c,d)=>{const h=d===0?"if":"else if";if(c==="mesh"){l.push(`        ${h} (kind == ${d}) {`),l.push("            MeshLight mrow = mesh_light_row(light_id, wl);"),r.forEach((m,p)=>{const g=m.mesh,x=p===0?"if":"else if";l.push(`            ${x} (light_id == ${m.id}) ls = mesh_light_sample(mrow, u_data_indices, u_data_vertices, u_data_records, ${g.tbase}, ${g.wposBase}, ${g.cdfBase}, ${g.triCount}, q.p, light_xi);`)}),l.push("            else { ls.pdf = 0.0; return ls; }   // defensive, never packed"),l.push("        }");return}l.push(`        ${h} (kind == ${d}) ls = ${c}_light_sample(${c}_light_row(light_id, wl), q.p, light_xi);`)}),l.push("        else { ls.pdf = 0.0; return ls; }   // unknown header — defensive, never packed"),l.push("    }"),u=!0);for(const c of i){const d=u?"else if":"if";l.push(`    ${d} (light_id < ${c.base+c.count}) {   // batch (region ${c.region}) instances`);const h=bs(c,`light_id - ${c.base}`,"wl",a);l.push(`        ${h.fetch}`),l.push(`        ls = sphere_light_sample(${h.ctor}, q.p, light_xi);`),l.push("    }"),u=!0}return l.push("    else { ls.pdf = 0.0; return ls; }   // out of range — defensive, never picked"),l.push("    ls.light_id = light_id;"),l.push("    ls.pdf *= select_pdf;   // total = per-light × selection (§6.1)"),l.push("    return ls;"),l.push("}"),n&&(l.push(""),l.push("// Two-stage selection (env-as-light D3): identical to the CDF regime — the tree"),l.push("// replaces only the finite stage; u_envSelectProb is the pInfinite stage."),l.push("LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {"),l.push("    if (xi.x < u_envSelectProb) {"),l.push("        vec2 env_xi = vec2(clamp(xi.x / u_envSelectProb, 0.0, 0.9999999), xi.y);"),l.push("        LightSample ls = environment_sample(q.p, env_xi, wl);"),l.push("        ls.pdf *= u_envSelectProb;"),l.push("        return ls;"),l.push("    }"),l.push("    float finite_x = clamp((xi.x - u_envSelectProb) / (1.0 - u_envSelectProb), 0.0, 0.9999999);"),l.push("    LightSample ls = lighting_sample_finite(q, vec2(finite_x, xi.y), wl);"),l.push("    ls.pdf *= (1.0 - u_envSelectProb);"),l.push("    return ls;"),l.push("}")),l.join(`
`)}function kh(e,t,n,i,r){const a=n?" * (1.0 - u_envSelectProb)":"",s=t.registryCount,o=["// Generated MIS pdf query (fable-light-bvh §3.3/§7) — the trail-replayed selection pmf"];o.push("float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit) {"),s>0&&(o.push(`    if (light_id < ${s}) {`),o.push(`        int kind = ${ys(t)};`),e.kinds.forEach((l,u)=>{if(!Y[l].delta){if(l==="mesh"){o.push(`        if (kind == ${u}) return light_tree_pmf(q, light_id)${a} * mesh_light_pdf(mesh_light_row(light_id, light_hit.wl), q.p, light_hit.p, light_hit.ng, wi);`);return}o.push(`        if (kind == ${u}) return light_tree_pmf(q, light_id)${a} * ${l}_light_pdf(${l}_light_row(light_id, light_hit.wl), q.p, light_hit.p, wi);`)}}),o.push("        return 0.0;"),o.push("    }"));for(const l of i){o.push(`    if (light_id < ${l.base+l.count}) {   // batch (region ${l.region}) instances`);const u=bs(l,`light_id - ${l.base}`,"light_hit.wl",r);o.push(`        ${u.fetch}`),o.push(`        return light_tree_pmf(q, light_id)${a} * sphere_light_pdf(${u.ctor}, q.p, light_hit.p, wi);`),o.push("    }")}return o.push("    return 0.0;"),o.push("}"),o.join(`
`)}const Ah=`// Box pixel filter — the reconstruction kernel h(u) is the indicator of the pixel square,
// so a sample is placed uniformly over the footprint (plain sub-pixel jitter).
// Provides: pixel_sample(coord, xi) → continuous film point (pixel units).

vec2 pixel_sample(vec2 coord, vec2 xi) {
    return coord + (xi - 0.5);   // uniform over the unit footprint
}
`,$h={box:{glsl:Ah,origin:"components/pixel/box/box.glsl"}};function Ih(e){const t=$h.box;return{...fe("pixel"),provides:[{name:"pixel_sample",signature:"vec2 pixel_sample(vec2 coord, vec2 xi)"}],blocks:[{origin:t.origin,source:t.glsl}]}}function Lh(e,t){return[e[0]-t[0],e[1]-t[1],e[2]-t[2]]}function qr(e,t){return[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]]}function zr(e){const t=Math.hypot(e[0],e[1],e[2]);return[e[0]/t,e[1]/t,e[2]/t]}function jr(e,t){const n=zr(Lh(t,e)),i=Math.abs(n[1])>.999999?[0,0,1]:[0,1,0],r=zr(qr(n,i)),a=qr(r,n);return{forward:n,right:r,up:a}}function Gr(e,t,n){n[e.path]={type:"float",default:e.default,name:e.name,group:"Camera",triggersReset:!0,...e.range?{range:e.range}:{}},e.uniform&&t.push({name:e.uniform,type:"float",parameterPath:e.path,default:e.default})}function Ur(e,t,n){n.push({name:e.uniform,type:e.type,parameterPath:e.inputs[0],...e.inputs.length>1?{parameterPaths:e.inputs}:{},default:e.fn(t),compute:i=>e.fn(i)})}function Ph(e){const t=U(e),n=t?e.default??.8:e,i=t?e.param:"camera.fov";return{control:{path:i,name:"FOV",default:n,...t&&e.min!==void 0&&e.max!==void 0?{range:[e.min,e.max]}:{}},tanFov:{uniform:"u_tanFov",type:"float",inputs:[i],fn:s=>Math.tan((s[i]??n)/2)}}}function Mh(e,t){const n=e.program.measurement.camera,i=ed(n.type),r={position:n.position??[0,0,8],target:n.target??[0,0,0]};let a="",s=jr(r.position,r.target);const o=(d,h)=>{const m=`${d.join(",")}|${h.join(",")}`;return m!==a&&(a=m,s=jr(d,h)),s},l=(d,h)=>({name:d,type:"vec3",parameterPath:"camera.position",parameterPaths:["camera.position","camera.target"],default:h(o(r.position,r.target)),compute:m=>h(o(m["camera.position"]??r.position,m["camera.target"]??r.target))}),u={...fe("camera"),provides:[{name:"camera_generateRay",signature:"Ray camera_generateRay(vec2 film, vec2 xiLens, Wavelengths wl)"}],blocks:[{origin:`components/camera/${i.type}/${i.type}.glsl`,source:i.glsl}],uniforms:[{name:"u_cameraPosition",type:"vec3",parameterPath:"camera.position",default:r.position},l("u_cameraForward",d=>d.forward),l("u_cameraRight",d=>d.right),l("u_cameraUp",d=>d.up),{name:"u_imageSize",type:"vec2",parameterPath:"engine.imageSize"},{name:"u_aspect",type:"float",parameterPath:"engine.imageSize",compute:d=>{const h=d["engine.imageSize"];return h&&h[1]!==0?h[0]/h[1]:1}}],parameters:{"camera.position":{type:"vec3",default:r.position,name:"Position",group:"Camera",triggersReset:!0},"camera.target":{type:"vec3",default:r.target,name:"Target",group:"Camera",triggersReset:!0}}},c={};if(n.type==="pinhole"||n.type==="thinlens"){const{control:d,tanFov:h}=Ph(n.fov);Gr(d,u.uniforms,u.parameters),c[d.path]=d.default,Ur(h,c,u.uniforms)}for(const d of i.controls?.(n)??[])Gr(d,u.uniforms,u.parameters),c[d.path]=d.default;for(const d of i.derived?.(n)??[])Ur(d,c,u.uniforms);return Object.assign(u.defines,i.defines?.(n)??{}),u}const Hr=`// Tabulated environment sampling: CDF cell masses followed by uniform solid-angle
// sampling inside the selected chart cell. PDFs use the stored CDF differences.
// Uncompensated proposals mix in a uniform sphere; compensated MIS proposals can
// intentionally have zero mass and rely on the competing BSDF proposal.
// Depends on chart mapping/cell sampling, environment_radiance, ENV_COMPENSATED,
// u_envCdfCond/u_envCdfMarg (R32F NEAREST), and u_envSize.

float env_cdf_marg(int j) { return texelFetch(u_envCdfMarg, ivec2(0, j), 0).r; }
float env_cdf_cond(int j, int i) { return texelFetch(u_envCdfCond, ivec2(i, j), 0).r; }

// The chart owns each cell's exact solid angle and its within-cell sampling.

float env_table_pdf(vec3 dir) {
    ivec2 sz = ivec2(u_envSize + 0.5);
    vec2 uv = env_chart_uv(dir);
    int i = clamp(int(uv.x * float(sz.x)), 0, sz.x - 1);
    int j = clamp(int(uv.y * float(sz.y)), 0, sz.y - 1);
    float dMarg = env_cdf_marg(j) - (j > 0 ? env_cdf_marg(j - 1) : 0.0);
    float dCond = env_cdf_cond(j, i) - (i > 0 ? env_cdf_cond(j, i - 1) : 0.0);
    return (dCond * dMarg) / env_texel_dOmega(j, sz);
}

// Keep inversion remainders below the upper cell boundary.
const float CDF_FRAC_MAX = 0.9999999;

vec3 env_sample_table(vec2 xi) {
    ivec2 sz = ivec2(u_envSize + 0.5);

    // Row: lower_bound over the marginal CDF (first j with cdf > xi.x)
    int lo = 0, hi = sz.y - 1;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (xi.x >= env_cdf_marg(mid)) lo = mid + 1; else hi = mid;
    }
    int j = lo;
    float mLo = (j > 0) ? env_cdf_marg(j - 1) : 0.0;
    float dMarg = env_cdf_marg(j) - mLo;
    float vFrac = (dMarg > 0.0) ? clamp((xi.x - mLo) / dMarg, 0.0, CDF_FRAC_MAX) : 0.5;

    // Column within the row: lower_bound over the conditional CDF
    lo = 0; hi = sz.x - 1;
    while (lo < hi) {
        int mid = (lo + hi) >> 1;
        if (xi.y >= env_cdf_cond(j, mid)) lo = mid + 1; else hi = mid;
    }
    int i = lo;
    float cLo = (i > 0) ? env_cdf_cond(j, i - 1) : 0.0;
    float dCond = env_cdf_cond(j, i) - cLo;
    float uFrac = (dCond > 0.0) ? clamp((xi.y - cLo) / dCond, 0.0, CDF_FRAC_MAX) : 0.5;

    return env_chart_sample(ivec2(i, j), vec2(uFrac, vFrac), sz);
}

// A bake can miss procedural detail, and float32 CDFs can erase dim HDR cells.
// The independent sphere component gives those directions nonzero density.
float env_uniform_fraction() {
    if (ENV_COMPENSATED) return 0.0;
    return env_cdf_marg(int(u_envSize.y) - 1) > 0.0 ? 0.0625 : 1.0;
}

float environment_pdf(vec3 dir) {
    float a = env_uniform_fraction();
    return (1.0 - a) * env_table_pdf(dir) + a / (4.0 * PI);
}

LightSample environment_sample(Point p, vec2 xi, Wavelengths wl) {
    float a = env_uniform_fraction();
    LightSample ls;
    if (xi.x < a) {
        float y = 1.0 - 2.0 * (xi.x / a);
        float r = sqrt(max(0.0, 1.0 - y * y));
        float phi = TWO_PI * xi.y;
        ls.wi = vec3(r * cos(phi), y, r * sin(phi));
    } else {
        ls.wi = env_sample_table(vec2((xi.x - a) / (1.0 - a), xi.y));
    }
    // Sky visibility ends at the same far clip used by BSDF misses.
    ls.distance = MAX_DIST;
    ls.radiance = environment_radiance(ls.wi, wl);
    ls.pdf = environment_pdf(ls.wi); // full mixture, before sky-versus-light selection
    ls.flags = 0u;                                            // NOT delta — BSDF paths hit the env on miss
    ls.light_id = -1;                                         // never consulted via light_of
    return ls;
}
`,bn="generated:environment",Wr={origin:"generated:env-rotate",source:`// Azimuth rotation, cs = (cos a, sin a) shipped as u_envRotCS (negate .y for −a)
vec3 env_rotate_cs(vec3 d, vec2 cs) {
    return vec3(cs.x * d.x - cs.y * d.z, d.y, cs.y * d.x + cs.x * d.z);
}`};function Vr(e){return{name:"u_envRotCS",type:"vec2",parameterPath:"env.rotation",default:[Math.cos(e),Math.sin(e)],compute:t=>{const n=t["env.rotation"]??e;return[Math.cos(n),Math.sin(n)]}}}function Xn(e,t){return(e==="octahedral"?"_oct":"")+(t?"_comp":"")}function Xr(e){const t=an[e];return[...t.needs,{origin:`components/env/${t.id}/${t.id}.glsl`,source:t.glsl}]}function Kr(e){return e==="octahedral"?"env.sizeOct":"env.size"}const Dh=`float environment_pdf(vec3 dir) {
    return 1.0 / (4.0 * PI);
}`,Ch=e=>`// Constant environment as a light (uniform sphere, T3)
LightSample environment_sample(Point p, vec2 xi, Wavelengths wl) {
    LightSample ls;
    float z = 1.0 - 2.0 * xi.x;
    float r = sqrt(max(0.0, 1.0 - z * z));
    float phi = TWO_PI * xi.y;
    ls.wi = vec3(r * cos(phi), z, r * sin(phi));
    ls.distance = MAX_DIST;                                        // the far clip — where a missed BSDF ray finds the sky
    ls.radiance = ${e};         // without visibility
    ls.pdf = 1.0 / (4.0 * PI);                                     // per-light; selection applied by lighting_sample
    ls.flags = 0u;                                                 // not delta — BSDF paths see the env on miss
    ls.light_id = -1;
    return ls;
}`;function yn(e,t){const n=[{name:"environment_radiance",signature:"Radiance environment_radiance(vec3 dir, Wavelengths wl)"}];return e&&(n.push({name:"environment_sample",signature:"LightSample environment_sample(Point p, vec2 xi, Wavelengths wl)"}),t!=="none"&&n.push({name:"environment_pdf",signature:"float environment_pdf(vec3 dir)",...t==="component"?{componentScoped:!0}:{}})),n}function Nh(e,t){const n=e.program.environment,i=e.program.environmentSamplable,r=a=>`${Le(a,qe.sky,{wl:"wl",color:e.program.measurement.color})} * u_envIntensity`;if(n.type==="constant"){const a=n.intensity,s=r(n.color),o=[{name:"u_envIntensity",type:"float",parameterPath:"env.intensity",default:a}],l={"env.intensity":{type:"float",default:a,range:[0,5],name:"Sky intensity",group:"Environment",triggersReset:!0}};Oe(n.color,"vec3","color",o,l,new Set,!0,e.program.measurement.color,qe.sky);const u=[{origin:bn,source:wn(`return ${s};`)}];return i&&u.push({origin:"generated:environment-sampler",source:Ch(s)}),e.program.environmentPdf&&u.push({origin:"generated:environment-pdf",source:Dh}),{...fe("environment"),blocks:u,uniforms:o,parameters:l,provides:yn(i,e.program.environmentPdf?"generated":"none")}}if(n.type==="image"){const a=n.intensity,s=n.rotation,o=[{name:"u_envIntensity",type:"float",parameterPath:"env.intensity",default:a},{name:"u_envRotation",type:"float",parameterPath:"env.rotation",default:s}],l={"env.intensity":{type:"float",default:a,range:[0,5],name:"Env intensity",group:"Environment",triggersReset:!0},"env.rotation":{type:"float",default:s,range:[-Math.PI,Math.PI],name:"Env rotation",group:"Environment",triggersReset:!0}},u=[Li,{origin:bn,source:`// Image radiance: the equirect map read through equirect_uv (sampler-chart-independent)
`+wn(`return ${r(st("texture(u_envMap, equirect_uv(dir)).rgb"))};`)}],c=[{name:"u_envMap",source:"extern:env_map"}];if(i){const{chart:d,compensation:h}=e.program.estimator.envSampler,m=Xn(d,h);u.splice(1,0,...Xr(d).filter(p=>p.origin!==Li.origin)),d==="octahedral"&&(u.splice(1,0,Wr),o.push(Vr(s))),u.push({origin:"components/env/sampler_cdf.glsl",source:`const bool ENV_COMPENSATED = ${h};
`+Hr}),c.push({name:"u_envCdfCond",source:`extern:env_cdf_cond${m}`},{name:"u_envCdfMarg",source:`extern:env_cdf_marg${m}`}),o.push({name:"u_envSize",type:"vec2",parameterPath:Kr(d),default:[1,1]})}return{...fe("environment"),blocks:u,uniforms:o,parameters:l,textures:c,provides:yn(i,i?"component":"none")}}if(n.type==="procedural"){const a=n.intensity,s=n.rotation,o=[{name:"u_envIntensity",type:"float",parameterPath:"env.intensity",default:a}],l={"env.intensity":{type:"float",default:a,range:[0,5],name:"Env intensity",group:"Environment",triggersReset:!0},"env.rotation":{type:"float",default:s,range:[-Math.PI,Math.PI],name:"Env rotation",group:"Environment",triggersReset:!0}},{chart:u,compensation:c}=e.program.estimator.envSampler,d=[Wr,{origin:bn,source:wn(`dir = env_rotate_cs(normalize(dir), u_envRotCS);
    return ${r(st(`(${n.glsl.source})`))};`)}];o.push(Vr(s));const h=[];if(i){const m=Xn(u,c);d.splice(1,0,...Xr(u)),d.push({origin:"components/env/sampler_cdf.glsl",source:`const bool ENV_COMPENSATED = ${c};
`+Hr}),h.push({name:"u_envCdfCond",source:`extern:env_cdf_cond${m}`},{name:"u_envCdfMarg",source:`extern:env_cdf_marg${m}`}),o.push({name:"u_envSize",type:"vec2",parameterPath:Kr(u),default:[1,1]}),u==="equirect"&&o.push({name:"u_envRotation",type:"float",parameterPath:"env.rotation",default:s})}return{...fe("environment"),blocks:d,uniforms:o,parameters:l,textures:h,provides:yn(i,i?"component":"none")}}return{...fe("environment"),blocks:[{origin:bn,source:wn("return SPECTRUM_ZERO;")}],provides:yn(!1,"none")}}function wn(e){return`// Environment radiance
Radiance environment_radiance(vec3 dir, Wavelengths wl) {
    ${e}
}`}function Oh(e){const t=(e.program.measurement.aovs??[]).map(n=>rn[n]);return{...fe("aov"),blocks:t.map(n=>({origin:`components/aov/${n.name}/${n.name}.glsl`,source:n.glsl})),provides:t.map(n=>({name:`${n.name}_aov`,signature:`vec3 ${n.name}_aov(int mat, Hit hit, Direction wo, MaterialProperties props, Spectrum weight)`})),requires:t.flatMap(n=>n.requires)}}function Fh(e){const t=e.estimator.lighting;return{nee:t!==null,mis:t?.method==="mis",media:e.media.present,scattering:e.media.scatteringArms,weightedAbsorption:e.media.weightedAbsorptionArms,mediumEmission:e.media.emission,nulls:e.media.nullInterfaces,deflecting:e.media.deflecting,dispersion:e.dispersion!==null&&e.dispersion.regions.length>0,transmission:e.materials.models.some(pt),twoSided:e.materials.twoSidedShading,envSamplable:e.environmentSamplable,envSelectLive:e.environmentSelectionLive,emitters:e.emitters.samplable,emittersPdf:e.emitters.lightingPdf,rr:e.estimator.russianRoulette,equiangular:t!==null&&e.media.scatteringArms&&e.estimator.mediumLightSampling==="equiangular"}}function Bh(e){const t=[qh(e)];return t.push("float combiner_w_emitter(PathState s, Hit hit) {"),e.nee&&e.emitters?(t.push("    // §6.2: a SAMPLABLE emitter found by a non-delta bounce competes with last","    // vertex's light sample. Path-only emitters and post-delta hits stay full-weight.","    // element resolves batch INSTANCE identity (fable-light-bvh §7); ignored elsewhere.","    int lid = light_of(hit.region_to, hit.element);","    if (lid < 0 || s.prev_was_delta) return 1.0;"),e.mis?t.push("    return power_heuristic(s.prev_bsdf_pdf, lighting_pdf(s.prev_query, s.ray.direction, lid, hit));"):t.push("    return 0.0;   // NEE already counted it at the previous vertex")):t.push("    return 1.0;   // T1 owns the emitter term outright in this program"),t.push("}"),t.push("float combiner_w_env(PathState s) {"),e.envSamplable&&e.nee?(t.push("    // Camera-direct and post-delta misses show the sky at full weight (§5/§8 line 3).","    if (s.prev_was_delta) return 1.0;"),e.mis?t.push(e.envSelectLive?"    return power_heuristic(s.prev_bsdf_pdf, u_envSelectProb * environment_pdf(s.ray.direction));   // stage-0 selection × per-light density":"    return power_heuristic(s.prev_bsdf_pdf, environment_pdf(s.ray.direction));   // env-only: selection folded to 1 (§6.1)"):t.push("    return 0.0;   // NEE already counted the samplable environment")):t.push("    return 1.0;   // environment not samplable in this program — T1 owns the sky term"),t.push("}"),e.nee&&(t.push("float combiner_w_light(int mat, LightSample ls, Direction wo, Hit hit, MaterialProperties props) {"),e.mis?t.push("    // Delta lights get weight 1 — BSDF sampling can never hit them (§6.4).","    if ((ls.flags & LIGHT_DELTA) != 0u) return 1.0;","    return power_heuristic(ls.pdf, interaction_surface_pdf(mat, ls.wi, wo, hit, props));"):t.push("    return 1.0;   // plain NEE: the light sample carries full weight"),t.push("}"),e.scattering&&!e.equiangular&&(t.push("float combiner_w_light_medium(LightSample ls, Direction wo_med, MediumProperties m_evt) {"),e.mis?t.push("    // Balances against the phase density — no cosine anywhere (§2.2).","    if ((ls.flags & LIGHT_DELTA) != 0u) return 1.0;","    return power_heuristic(ls.pdf, interaction_medium_pdf(ls.wi, wo_med, m_evt));"):t.push("    return 1.0;   // plain NEE at the medium site"),t.push("}"))),{origin:"generated:transport/combiner",source:t.join(`
`)}}function qh(e){return`// ── Combiner (generated): ${e.nee?e.mis?"pt-mis — the power heuristic at every shared term":"pt-nee — T2 at weight 1; T1's shared-term weight is the binary rule":"pt — T1 is the only technique; every weight is 1 (this IS the strategy)"} ──`}const zh=`// T1 — KERNEL SAMPLING (fable-components §7; emitted shape per fable-transport-glsl-target §3).
// One draw serves two estimator terms: the recursion's next segment AND a direct-
// lighting sample scored where it LANDS (the deferred sites below), with the record
// kernel_record carried forward. Weights are the combiner's; this file is the math.
// Provides: kernel_score_miss(), kernel_score_emitter_hit(), kernel_sample_continuation().
// Depends on: PathState core (ray/throughput/radiance ONLY — the static-file rule),
//             combiner_w_env/combiner_w_emitter, kernel_record (generated),
//             interaction_surface_sample/_emission, material_is_emissive,
//             environment_radiance, scene_material_properties, material_of.

void kernel_score_miss(inout PathState s) {
    // Deferred scoring, boundary case: the sample escaped to the environment.
    s.radiance += s.throughput * combiner_w_env(s) * environment_radiance(s.ray.direction, s.ray.wl);
}

void kernel_score_emitter_hit(inout PathState s, Hit hit, int mat, Direction wo, MaterialProperties props) {
    // Deferred scoring: emission keys on region_to (§6.2 — you receive emission from
    // the region ahead, NOT the owner; they differ at exits).
    int mat_emit = material_of(hit.region_to);
    if (!material_is_emissive(mat_emit)) return;
    // No ternary: ANGLE rejects '?:' on struct operands (ESSL restriction).
    MaterialProperties eprops = props;
    if (mat_emit != mat) eprops = scene_material_properties(mat_emit, hit.p, hit.uv, hit.element, hit.wl);
    s.radiance += s.throughput * combiner_w_emitter(s, hit) * interaction_surface_emission(mat_emit, wo, hit, eprops);
}

bool kernel_sample_continuation(inout PathState s, Hit hit, int mat, Direction wo, MaterialProperties props, out InteractionSample bs) {
    // Sample-returns-weight collapses scatter+shade+pdf into one line (§2.1).
    bs = interaction_surface_sample(mat, wo, hit, props, random(), random2());
    if (spectrum_is_black(bs.weight)) return false;
    s.throughput *= bs.weight;
    kernel_record(s, bs.pdf, light_query_surface(mat, hit), (bs.flags & LOBE_DELTA) != 0u);
    return true;
}
`,jh=`// T1's medium sampling site (included when scattering media exist).
// Provides: kernel_sample_phase().
// Depends on: PathState core, kernel_record (generated), scene_medium_properties,
//             make_ray, interaction_medium_sample (generated dispatch over the
//             registered phase models).

void kernel_sample_phase(inout PathState s, int med_mat, Point p_evt, Direction wo_med) {
    // Phase sample (§3.5): both current occupants (hg, rayleigh) sample their density
    // exactly, so weight is SPECTRUM_ONE; an inexact phase sampler would carry its
    // ratio in ps.weight and this line already honors it.
    InteractionSample ps = interaction_medium_sample(wo_med, scene_medium_properties(med_mat, p_evt, s.ray.wl), random2());
    s.throughput *= ps.weight;
    kernel_record(s, ps.pdf, light_query_medium(p_evt), false);
    s.ray = make_ray(p_evt, ps.wi, s.ray.wl);   // continue from the event — no surface offset
}
`;function Gh(e){const t=[`    bool prev_was_delta;     // kernel's record: camera "bounce" counts as delta (§6.2)`];return e.mis&&t.push("    float prev_bsdf_pdf;     // kernel's record, MIS: the BSDF side of the power heuristic","    LightQuery prev_query;   //   (reference §8) — the STORED selection context (fable-light-bvh","                             //   §3.2 v1.5): the pmf replays exactly what the sampler saw."),t}function Uh(e){const t=["    s.prev_was_delta = true;"];return e.mis&&t.push("    s.prev_bsdf_pdf = 0.0;","    s.prev_query = LightQuery(ray.origin, vec3(0.0), false);"),t}function Hh(e){const t=["// ── Kernel record (generated): the ONE writer of T1's carried state ──","// The query arrives from the SAME generated constructor the NEE call used at","// this vertex — stored-context replay (fable-light-bvh §3.2 v1.5).","void kernel_record(inout PathState s, float pdf, LightQuery q, bool is_delta) {","    s.prev_was_delta = is_delta;"];return e.mis&&t.push("    s.prev_bsdf_pdf = pdf;","    s.prev_query = q;"),t.push("}"),{origin:"generated:transport/kernel-record",source:t.join(`
`)}}function Wh(e){const t=[{origin:"components/transport/techniques/kernel/kernel.glsl",source:zh}];return e.scattering&&t.push({origin:"components/transport/techniques/kernel/kernel_phase.glsl",source:jh}),t}function Vh(e){const t=["interaction_surface_sample","interaction_surface_emission","material_is_emissive","environment_radiance","light_query_surface"];return e.nee&&e.emitters&&t.push("light_of"),e.emittersPdf&&t.push("lighting_pdf"),e.scattering&&t.push("interaction_medium_sample","light_query_medium"),e.envSamplable&&e.mis&&t.push("environment_pdf"),t}const Xh=`// T2 — LIGHT SAMPLING / NEE, surface site (included when NEE is on).
// Both edge endpoints known immediately: sample, shadow-test, score — all local.
// Provides: light_sample_direct().
// Depends on: PathState core, combiner_w_light (generated), lighting_sample,
//             shadow_transmittance, shadow_crossings_left (generated), material_has_nondelta_lobes,
//             interaction_surface_eval, ray_spawn, ambient_direction_to, ambient_dot.

void light_sample_direct(inout PathState s, Hit hit, int mat, Direction wo, MaterialProperties props) {
    // Pure-delta materials skip NEE: their eval is zero, the march would be wasted.
    if (!material_has_nondelta_lobes(mat)) return;
    LightSample ls = lighting_sample(light_query_surface(mat, hit), random2(), hit.wl);
    if (ls.pdf <= 0.0) return;
    // The shadow ray tests the segment from the surface to the sampled LIGHT POINT. Its origin is
    // moved hit.eps off the surface (ray_spawn), so its direction is re-aimed from there at the
    // light point: kept parallel to ls.wi it would pass beside the point, hit.eps away, and at a
    // slant it would meet the light's own surface before the back-off. Only visibility uses the
    // aimed direction; f, the cosine and the pdfs below keep ls.wi from hit.p. vis is the
    // per-channel transmittance (§6.3); the walker takes the light point, which fixes its far
    // bound, and the null crossings this path may still make (measurement.maxNullCrossings).
    Point light_p = ambient_geodesic(hit.p, ls.wi, ls.distance);
    Ray shadow_ray = ray_spawn(hit, ls.wi);
    shadow_ray.direction = ambient_direction_to(shadow_ray.origin, light_p);
    Spectrum vis = shadow_transmittance(shadow_ray, light_p, shadow_crossings_left(s));
    if (spectrum_is_black(vis)) return;
    Spectrum f = interaction_surface_eval(mat, ls.wi, wo, hit, props);   // bare f (§2.2)
    float cos_i = abs(ambient_dot(ls.wi, hit.frame.n, hit.p));           // transport applies the cosine (metric)
    s.radiance += s.throughput * ls.radiance * f * cos_i * vis * combiner_w_light(mat, ls, wo, hit, props) / ls.pdf;
}
`,Kh=`// T2's medium site (included when NEE ∧ scattering media).
// Provides: light_sample_direct_medium().
// Depends on: PathState core, combiner_w_light_medium (generated), lighting_sample,
//             shadow_transmittance, shadow_crossings_left (generated), scene_medium_properties, make_ray,
//             interaction_medium_eval (generated dispatch over the registered phase models).

void light_sample_direct_medium(inout PathState s, int med_mat, Point p_evt, Direction wo_med) {
    // Phase EVAL, NO cosine (§2.2 — the cosine is a surface Jacobian).
    MediumProperties m_evt = scene_medium_properties(med_mat, p_evt, s.ray.wl);
    LightSample ls = lighting_sample(light_query_medium(p_evt), random2(), s.ray.wl);
    if (ls.pdf <= 0.0) return;
    // Pass the LIGHT POINT (drift-free target; the walker measures its back-off against it) and
    // the null crossings this path may still make.
    Point light_p = ambient_geodesic(p_evt, ls.wi, ls.distance);
    Spectrum vis = shadow_transmittance(make_ray(p_evt, ls.wi, s.ray.wl), light_p, shadow_crossings_left(s));
    if (spectrum_is_black(vis)) return;
    s.radiance += s.throughput * ls.radiance * interaction_medium_eval(ls.wi, wo_med, m_evt) * vis * combiner_w_light_medium(ls, wo_med, m_evt) / ls.pdf;
}
`;function Yh(e){if(!e.nee)return[];const t=[{origin:"components/transport/techniques/light/light.glsl",source:Xh}];return e.scattering&&!e.equiangular&&t.push({origin:"components/transport/techniques/light/light_medium.glsl",source:Kh}),t}function Qh(e){if(!e.nee)return[];const t=["lighting_sample","light_query_surface","shadow_transmittance","material_has_nondelta_lobes","interaction_surface_eval"];return e.mis&&t.push("interaction_surface_pdf"),e.scattering&&!e.equiangular&&(t.push("interaction_medium_eval","light_query_medium"),e.mis&&t.push("interaction_medium_pdf")),t}const Zh=`// T2 variant — EQUIANGULAR medium NEE, per-segment site (Kulla–Fajardo 2012;
// impl-plan-equiangular). Places the direct-lighting vertex along the segment by the
// angle subtended at the light: pdf(t) ∝ 1/d²(t)-to-light, cancelling the integrand's
// peak that transmittance placement is blind to. Runs ONCE per medium segment with
// segment-start throughput, independent of whether the transmittance sample scatters —
// that independence is the technique's point. Replaces light_medium.glsl's at-vertex
// site under estimator.mediumLightSampling 'equiangular'.
// V1 pins (Validator-enforced): delta lights only; nee only (weight 1 — no combiner
// call until placement-MIS is designed); homogeneous T(0,t) (analytic, matching the
// volumeSampling='analytic' axis). EUCLIDEAN math (t_c, h are extrinsic distances —
// like the analytic medium bodies; curved-space equiangular is a research item).
// Provides: equiangular_sample_direct().
// Depends on: PathState core, lighting_query_delta (generated), shadow_transmittance,
//             shadow_crossings_left (generated),
//             scene_medium_properties, interaction_medium_eval (generated dispatch),
//             spectrum_exp, ambient_geodesic, make_ray.

void equiangular_sample_direct(inout PathState s, int med_mat, float t_max) {
    Point o = s.ray.origin;
    Direction d = s.ray.direction;
    Point pos; Spectrum intensity;
    float select_pdf = lighting_query_delta(random(), pos, intensity, s.ray.wl);

    // The light's frame over the segment: closest approach t_c, perpendicular h.
    vec3 D = pos - o;
    float t_c = dot(D, d);
    float h2 = max(dot(D, D) - t_c * t_c, 1e-8);   // clamp: light on the ray line
    float h = sqrt(h2);

    // Uniform in subtended angle: t = t_c + h·tan(θ); atan2 form is stable at |t−t_c| ≫ h.
    float theta_a = atan(0.0 - t_c, h);
    float theta_b = atan(t_max - t_c, h);
    float theta = mix(theta_a, theta_b, random());
    float t = t_c + h * tan(theta);
    float pdf_t = h / ((theta_b - theta_a) * (h2 + (t - t_c) * (t - t_c)));

    Point p_evt = ambient_geodesic(o, d, t);
    MediumProperties m_evt = scene_medium_properties(med_mat, p_evt, s.ray.wl);

    // Segment transmittance to the sampled vertex — analytic, homogeneous (§4; the v1
    // homogeneous pin — the analytic arm's closed form, restated at this second site).
    Spectrum T_seg = spectrum_exp(-(m_evt.sigma_a + m_evt.sigma_s) * t);

    vec3 to_light = pos - p_evt;
    float d2 = max(dot(to_light, to_light), 1e-8);
    float dist = sqrt(d2);
    Direction wi = to_light / dist;
    // pos = the light POINT (drift-free target); the path's remaining null-crossing budget.
    Spectrum vis = shadow_transmittance(make_ray(p_evt, wi, s.ray.wl), pos, shadow_crossings_left(s));
    if (spectrum_is_black(vis)) return;

    // Delta convention (§6.1): 1/d² folds into the incident radiance here. Phase EVAL,
    // NO cosine (§2.2). σ_s is explicit — this estimate rides no medium_sample weight.
    Direction wo_med = -d;
    s.radiance += s.throughput * T_seg * m_evt.sigma_s * interaction_medium_eval(wi, wo_med, m_evt)
        * (intensity / d2) * vis / (pdf_t * select_pdf);
}
`;function Jh(e){return e.equiangular?[{origin:"components/transport/techniques/equiangular/equiangular.glsl",source:Zh}]:[]}function em(e){return e.equiangular?["lighting_query_delta","shadow_transmittance","scene_medium_properties","interaction_medium_eval"]:[]}const tm=`// MIS math — transport shared part, included by the integrator iff the estimator is
// 'mis' (conditional INCLUSION, not preprocessor gating — item-9 commit D). Called only
// by combiner-emitted weights; forward-declared via the transport \`provides\` seam.
// Power heuristic, β = 2 (§6.4) — ONE definition; both MIS sides use it (reference §8).
float power_heuristic(float pf, float pg) {
    float f2 = pf * pf;
    // A near-singular pdf (e.g. a very narrow lobe) can overflow its square to +inf, and
    // inf/inf is NaN — one NaN sample poisons the pixel's running mean forever. Its weight
    // is 1 in the limit (pbrt-v4's PowerHeuristic has the same guard). A threshold compare
    // rather than isinf(): some WebGL drivers compile isinf() under no-inf assumptions.
    if (f2 >= 1.0e38) return 1.0;
    return f2 / max(1e-20, f2 + pg * pg);
}
`;function nm(e){const t=Fh(e),n=[rm(t),am(t)];t.mis&&n.push({origin:"components/transport/math_mis.glsl",source:tm}),n.push(Bh(t),Hh(t)),t.dispersion&&n.push(dm()),t.rr&&n.push(om(t)),t.rr&&t.weightedAbsorption&&n.push(lm(t)),t.nee&&n.push(sm(t)),n.push(...Wh(t),...Yh(t),...Jh(t),cm(e,t));const i={};return t.nulls&&(i.MAX_NULL_CROSSINGS=String(e.measurement.maxNullCrossings)),t.rr&&(i.RR_MAX_SURVIVAL=G(t.rr.maxSurvival??.95)),{feature:"transport",blocks:n,defines:i,uniforms:[],parameters:{},textures:[],provides:[{name:"transport_trace",signature:`Radiance transport_trace(${ws(e)})`},{name:"light_query_surface",signature:"LightQuery light_query_surface(int mat, Hit hit)"},{name:"light_query_medium",signature:"LightQuery light_query_medium(Point p)"}],requires:[...im(t,e),...Vh(t),...Qh(t),...em(t)]}}function ws(e){return["Ray ray",...(e.measurement.aovs??[]).map(t=>`out vec3 aov_${t}`)].join(", ")}function im(e,t){const n=["scene_intersect","material_of","scene_material_properties"];for(const i of t.measurement.aovs??[])n.push(`${i}_aov`);return e.media&&n.push("material_has_medium","medium_sample","scene_region_at"),e.scattering&&n.push("scene_medium_properties"),e.rr&&e.weightedAbsorption&&n.push("medium_survival"),e.nulls&&n.push("is_null_interface"),e.transmission&&n.push("ior_of"),e.dispersion&&n.push("surface_uses_dispersion"),e.twoSided&&n.push("material_two_sided"),n}function rm(e){return{origin:"generated:transport/light-query",source:["// ── Light-query constructors (generated policy — fable-light-bvh §3.2) ──","LightQuery light_query_surface(int mat, Hit hit) {",`    return LightQuery(hit.p, hit.frame.n, ${e.twoSided?"material_two_sided(mat)":"false"});`,"}","LightQuery light_query_medium(Point p) {","    return LightQuery(p, vec3(0.0), false);   // no orientation at a medium event","}"].join(`
`)}}function am(e){const t=["// ── Path state (generated §3.4-style: the union of fields the included parts declare) ──","struct PathState {","    Ray ray;","    Spectrum throughput;","    Radiance radiance;",...Gh(e)];return e.dispersion&&t.push("    bool wavelengths_collapsed;"),e.media&&t.push("    int current_medium;      // walk, §4.4: THE medium variable — classified, never a stack"),e.nulls&&t.push("    int null_crossings;      // walk: crossings so far, against measurement.maxNullCrossings"),e.transmission&&t.push("    float eta_scale;         // walk, §7.2: η² compression divided out of the RR metric only"),t.push("};","","PathState path_state_init(Ray ray) {","    PathState s;","    s.ray = ray;","    s.throughput = SPECTRUM_ONE;","    s.radiance = SPECTRUM_ZERO;",...Uh(e)),e.dispersion&&t.push("    s.wavelengths_collapsed = false;"),e.media&&t.push("    s.current_medium = scene_region_at(ray.origin);   // camera may start inside a medium"),e.nulls&&t.push("    s.null_crossings = 0;"),e.transmission&&t.push("    s.eta_scale = 1.0;"),t.push("    return s;","}"),{origin:"generated:transport/state",source:t.join(`
`)}}function sm(e){return{origin:"generated:transport/shadow-crossings",source:["// ── Null crossings a shadow ray from this vertex may make (generated) ──","int shadow_crossings_left(PathState s) {",e.nulls?"    return MAX_NULL_CROSSINGS - s.null_crossings;":"    return 0;   // no null interfaces in this scene","}"].join(`
`)}}function om(e){const t=e.transmission?"spectrum_max(s.throughput) * s.eta_scale);   // η²-corrected (§7.2 note)":"spectrum_max(s.throughput));   // §2.5: basis-agnostic, no Rec.709 weights";return{origin:"generated:transport/roulette",source:["// ── Russian roulette (generated): §7.2 — once per iteration, post-weight, both sites ──","bool roulette(inout PathState s, int bounce) {",`    if (bounce < ${e.rr.startDepth}) return true;`,`    float p_survive = min(RR_MAX_SURVIVAL, ${t}`,"    if (p_survive <= 0.0) return false;   // a dead path: random() can be 0, and 0/0 is NaN","    if (random() > p_survive) return false;","    s.throughput /= p_survive;","    return true;","}"].join(`
`)}}function lm(e){return{origin:"generated:transport/roulette-interior",source:["// ── Interior roulette (generated): survive in proportion to how much THIS collision","// dimmed the path — docs/fable-subsurface.md §6 ──","//","// A scattering collision has a LOCAL, exactly-known survival probability: the factor","// the volume arm just applied to the throughput. Multiplying the weight by that factor","// and then surviving with probability EQUAL to it leaves the weight exactly unchanged","// and ends the path at precisely the physical absorption rate. That is not a different","// estimator from the weighted one — it is the same estimator with the survival","// probability it should always have had, which is why this costs one function and no","// change to any volume arm.","//","// TWO DELIBERATE ABSENCES vs roulette():","//   RR_MAX_SURVIVAL — the ceiling exists for a LOSSLESS interaction (clear glass, whose","//     transmission weight is exactly 1 forever, so nothing else could ever end the","//     path). A scattering collision is never lossless, so here the ceiling would BE the","//     terminator: it would cull paths that physically continue and tax every survivor","//     by 1/p for nothing. That compounding factor over hundreds of collisions is the","//     firefly noise this rule exists to remove.","//   eta_scale — it corrects an ACCUMULATED radiance compression across interfaces, and","//     this metric is one event, so there is nothing accumulated to correct.","//","// THE SURVIVAL COMES FROM THE MEDIUM, NOT FROM THE EVENT WEIGHT. An earlier version of","// this rule passed ms.weight, which LOOKS like the dimming factor but is a product:","// the single-scattering albedo (the part this rule is about) times the chromatic","// channel-selection MIS ratio, times — in the GRIN arm — an eta^2 radiance compression.","// Only the first factor is a probability. The consequence was not academic: for any","// medium with a CHROMATIC sigma_t the MIS ratio pushes the product above 1, the clamp","// bound at exactly 1, and the rule did nothing at all — in precisely the dense chromatic","// media (skin, marble) that motivated it. medium_survival() answers sigma_s/sigma_t per","// channel, so THERE IS NO CLAMP HERE, and its absence is the proof the quantity is right.","bool roulette_interior(inout PathState s, int bounce, Spectrum survival) {",`    if (bounce < ${e.rr.startDepth}) return true;`,"    // The BRIGHTEST channel, not the mean: never end a path that still carries a bright","    // channel. Averaging would kill paths whose surviving energy sits in one channel,","    // which is exactly the chromatic case that matters (a dense medium whose red travels","    // far and whose blue does not).","    float p_survive = spectrum_max(survival);","    if (p_survive <= 0.0) return false;        // a pure absorber: the path ends here","    // p == 1 (a lossless medium) is deliberately NOT short-circuited. The draw cannot","    // change the outcome and the divide is by one, so an early return would be free","    // correctness-wise — but it would stop consuming a random number, decorrelating the","    // sample stream of every lossless-medium witness (haze, fogcube, F-BOX-M, sss-furnace)","    // for no gain. Stream stability is worth more than one skipped draw.","    if (random() > p_survive) return false;","    s.throughput /= p_survive;","    return true;","}"].join(`
`)}}function cm(e,t){const n=e.measurement.maxBounces,i=e.measurement.aovs??[],r=[`// ── The walk (generated): pt${t.media?" over media":""} — the estimator's table of contents ──`,`// Budget: paths with at most ${n} scattering events. The final iteration (bounce == ${n})`,"// only scores emission; NEE and the continuation would add an event beyond the budget.",`Radiance transport_trace(${ws(e)}) {`,...i.map(a=>`    aov_${a} = vec3(0.0);   // stays 0 unless the path reaches a surface before any event`),"    PathState s = path_state_init(ray);",`    for (int bounce = 0; bounce <= ${n}; bounce++) {`,"        Hit hit;"];return t.media?(r.push("        bool boundary = scene_intersect(s.ray, hit);","","        // The volumetric component's call site (§2): one segment, ending at the","        // boundary or far clip; entering/exiting is the interface machinery below.","        int med_mat = material_of(s.current_medium);","        if (material_has_medium(med_mat)) {"),t.equiangular&&r.push("            // Per-SEGMENT direct light (equiangular placement, segment-start throughput) —","            // independent of the transmittance sample below; replaces the at-vertex site.","            // It places a scattering event on this segment, so it is part of the budget.",`            if (bounce < ${n}) equiangular_sample_direct(s, med_mat, boundary ? hit.t : MAX_DIST);`),r.push("            MediumSample ms = medium_sample(med_mat, s.ray, boundary ? hit.t : MAX_DIST, random2());"),t.mediumEmission&&r.push("            // Inline source term (impl-plan-medium-emission; the §3 partition rule):","            // ms.radiance is weighted relative to SEGMENT-START throughput — add before","            // the segment weight multiplies in.","            s.radiance += s.throughput * ms.radiance;"),r.push("            s.throughput *= ms.weight;"),t.deflecting&&(r.push("            if (ms.deflected) {","                // ---- GRIN HANDOFF (impl-plan-grin-interface) ---- the ODE walker carried the","                // ray along the bent path to just INSIDE the wall; spawn the continuation and","                // let the NEXT iteration's surface hit own the crossing — the wall's material","                // ('none' pass-through or dielectric Fresnel/TIR with the local n) fires there,","                // so current_medium is deliberately UNCHANGED here. THE GLASS RULE: the bend is","                // a deterministic DELTA event — record it so a subsequent emitter hit scores at","                // full weight (NEE cannot sample bent connections; its shadow rays see the","                // region as opaque — the transmittance twin of this line). The traversal is","                // ONE event of the bounce budget however long it was: the walker ends long","                // and trapped traversals (a Maxwell fisheye orbit) by its own unbiased","                // roulette and returns only at the wall. Re-entries after TIR at a dielectric","                // wall (whispering-gallery loops) are new traversals, each one event.",`                if (bounce == ${n}) break;   // the bend is an event: over budget`,"                kernel_record(s, 1.0, light_query_medium(ms.exit_p), true);"),t.transmission&&r.push("                s.eta_scale *= ms.eta_scale;   // interior L/n² compression (§7.2)"),r.push("                s.ray = make_ray(ms.exit_p, ms.exit_dir, s.ray.wl);","                continue;","            }")),t.scattering&&(r.push("            if (ms.scattered) {","                // ---- MEDIUM EVENT ---- The event ray comes FROM THE ARM (impl-plan-grin-media:","                // a bent event is not recomputable from (origin, dir, t), so every scattering","                // arm reports position + incident direction on exit_p/exit_dir).",`                if (bounce == ${n}) break;   // a scattering event: over budget`,"                Point p_evt = ms.exit_p;","                Direction wo_med = -ms.exit_dir;"),t.nee&&!t.equiangular&&r.push("                light_sample_direct_medium(s, med_mat, p_evt, wo_med);"),r.push("                kernel_sample_phase(s, med_mat, p_evt, wo_med);"),t.rr&&t.weightedAbsorption&&r.push("                if (!roulette_interior(s, bounce, medium_survival(med_mat, p_evt, s.ray.wl))) break;"),r.push("                continue;   // medium events COUNT toward the bounce budget (§7.2)","            }")),r.push("        }","        if (!boundary) { kernel_score_miss(s); break; }","","        // §4.4 self-heal: a missed boundary event mistracks one segment and repairs here.","        if (hit.region_from != s.current_medium) s.current_medium = hit.region_from;")):r.push("        if (!scene_intersect(s.ray, hit)) { kernel_score_miss(s); break; }"),r.push("        int mat = material_of(hit.region_owner);   // §4.1: the boundary OWNER's BSDF shades"),t.nulls&&r.push("        // §3.6 null interface: not an optical event — pass through, no bounce consumed.","        // A crossing past measurement.maxNullCrossings leaves the measured set: the path ends.","        if (is_null_interface(mat)) {","            s.current_medium = hit.region_to;","            s.ray = ray_spawn(hit, s.ray.direction);","            s.null_crossings++;","            if (s.null_crossings > MAX_NULL_CROSSINGS) break;","            bounce--;","            continue;","        }"),r.push("        MaterialProperties props = scene_material_properties(mat, hit.p, hit.uv, hit.element, hit.wl);","        Direction wo = -s.ray.direction;"),i.length>0&&r.push("        if (bounce == 0) {",...i.map(a=>`            aov_${a} = ${a}_aov(mat, hit, wo, props, s.throughput);`),"        }"),r.push("","        kernel_score_emitter_hit(s, hit, mat, wo, props);   // settle last bounce's deferred estimate",`        if (bounce == ${n}) break;   // budget reached: emission is the last term counted`),t.dispersion&&r.push("        if (surface_uses_dispersion(mat, hit.region_from, hit.region_to)) collapse_wavelengths(s);"),t.nee&&r.push("        light_sample_direct(s, hit, mat, wo, props);        // NEE: sample + score locally"),r.push("        InteractionSample bs;","        if (!kernel_sample_continuation(s, hit, mat, wo, props, bs)) break;"),t.media&&r.push("        if ((bs.flags & LOBE_TRANSMISSION) != 0u) s.current_medium = hit.region_to;   // §4.4 tracking"),t.transmission&&r.push("        // Accumulate the η² compression this crossing added (§7.2).","        if ((bs.flags & LOBE_TRANSMISSION) != 0u) {","            float r = ior_of(hit.region_to, hit.p, hit.wl) / ior_of(hit.region_from, hit.p, hit.wl);","            s.eta_scale *= r * r;","        }"),t.rr&&r.push("        if (!roulette(s, bounce)) break;"),r.push("        s.ray = ray_spawn(hit, bs.wi);   // escape wi's side along the geodesic","    }","    return s.radiance;","}"),{origin:"generated:transport/walk",source:r.join(`
`)}}function dm(){return{origin:"generated:transport/collapse",source:`
void collapse_wavelengths(inout PathState s) {
    if (s.wavelengths_collapsed) return;
    s.throughput = spectrum_collapse_to_hero(s.throughput);
    s.wavelengths_collapsed = true;
}`}}const um=e=>`    vec2 pixel = gl_FragCoord.xy + u_pixelOffset;
    // Seed with the GLOBAL pixel (tile offset included) — seeding with the local
    // gl_FragCoord replays the identical RNG stream in every tile of a tiled render.
    // sampleCount decorrelates samples within a render; resetSalt (bumped per
    // accumulation reset) decorrelates across resets (§2.11).
    rng_init(uvec2(pixel), uint(u_sampleCount), uint(u_resetSalt));

    vec2 film = pixel_sample(pixel, random2());   // sub-pixel placement (pixel/ footprint)
    vec2 xiLens = random2();                       // lens-disk sample — cameras without aperture ignore it
    WavelengthSample camera_sample = wavelengths_sample();
    Ray ray = camera_generateRay(film, xiLens, camera_sample.wl);
${e.map(t=>`    vec3 ${t.name}_sample;
`).join("")}    Radiance L = transport_trace(${["ray",...e.map(t=>`${t.name}_sample`)].join(", ")});
    vec3 color = color_to_pixel(film, ray.direction, L, camera_sample);`;function hm(e){const t=e[0],n=["void main() {",um(e.filter(r=>r.role==="aov")),""],i=e.filter(r=>r.previous!==null);if(i.length>0){n.push("    ivec2 coord = ivec2(gl_FragCoord.xy);");for(const r of i)n.push(`    vec3 ${r.name}_previous = texelFetch(${r.previous}, coord, 0).rgb;`)}for(const r of e){const a=r.role==="aov"?`${r.name}_sample`:"color",s=r.role==="statistic"?`${r.name}_previous, ${t.name}_previous, ${t.name}_new, color, u_sampleCount`:r.previous!==null?`${r.name}_previous, ${a}, u_sampleCount`:a;n.push(`    vec3 ${r.name}_new = ${r.update}(${s});`)}for(const r of e)n.push(`    ${r.output} = vec4(${r.name}_new, 1.0);`);return n.push("}"),n.join(`
`)}function mm(e,t){const n=e.program.estimator.accumulation.type,i=ni[n];if(i===void 0)return t.error("invalid-setting",`Accumulation type '${n}' not yet supported`).add(),{...fe("accumulation"),blocks:[{origin:`generated:main-${n}`,source:"// unsupported accumulation"}]};const r=Za(e.program.estimator.accumulation),a=e.pipeline.pictures.filter(s=>s.previous!==null).map(s=>`uniform sampler2D ${s.previous};`);return{...fe("accumulation"),blocks:[...a.length?[{origin:"generated:accumulation-inputs",source:a.join(`
`)}]:[],{origin:`components/accumulator/${i.type}/${i.type}.glsl`,source:i.glsl},...r!==null?[{origin:`components/accumulator/${r}/${r}.glsl`,source:i.statistics[r].glsl}]:[],{origin:"generated:accumulation-main",source:hm(e.pipeline.pictures)}],uniforms:[{name:"u_sampleCount",type:"int",parameterPath:"engine.sampleCount"},{name:"u_pixelOffset",type:"vec2",parameterPath:"engine.pixelOffset",default:[0,0]}],requires:["pixel_sample","camera_generateRay","wavelengths_sample","transport_trace","color_to_pixel"]}}function pm(e,t){const n=[du(e),xu(e),Xu(e),ph(e),Ih(),Mh(e),Nh(e),Oh(e),nm(e.program),mm(e,t)],i=[n[0],fm(n),...n.slice(1)];return Kd(i,t)}function fm(e){const t=["// ── Interface header (generated): the seams this program links ──"];for(const n of e)if(n.provides.length!==0){t.push(`// ${n.feature}:`);for(const i of n.provides)t.push(`${i.signature};`)}return{...fe("interfaces"),blocks:[{origin:"generated:interfaces",source:t.join(`
`)}]}}function xs(e){return`${e}-pass`}function gm(e,t,n=[]){const i=t.pipeline,r={pathtracer:`${e}-main`,display:`${e}-display`},a=Object.fromEntries(n.map(s=>[s.name,s.source]));return{framebuffers:i.framebuffers.map(s=>({id:s.id,type:s.type,format:s.format})),passes:i.passes.map(s=>({id:xs(s.role),shader:r[s.role]??`${e}-${s.role}`,inputs:{textures:s.role==="pathtracer"?{...s.inputs,...a}:s.inputs},output:s.output,execution:{type:"once"}})),postFrame:{swaps:i.swaps.map(s=>({type:"swap",buffers:s.buffers}))}}}function vm(e){const t=[];for(const n of e)t.push({uniform:n.name,parameters:n.parameterPaths??[n.parameterPath],type:n.type,compute:n.compute??(i=>i[n.parameterPath]??n.default)});return t}function _m(e){return{passId:xs("display"),inputs:Object.fromEntries(e.map(t=>[t.display,Rn(At(t,"previous"))])),output:"ldr"}}function bm(e){const t={};for(const n of e){const{bufferId:i,attachment:r}=At(n,"previous");t[n.name]={bufferId:i,format:"float",...r>0?{attachment:r}:{},picture:{view:n.view,formats:n.formats}}}return t.ldr={bufferId:"ldr",format:"byte"},t}function ym(e,t,n,i){const r=`${n.id}-${t.id}`,a=pm(e,i),s=e.pipeline.pictures,{shaders:o,sourceMaps:l}=jd(a,r,e.program.view.tonemap,s),u=4;s.length>u&&i.error("invalid-setting",`The render keeps ${s.length} pictures (${s.map(x=>x.name).join(", ")}) — over the guaranteed WebGL2 floor of ${u} draw buffers (MAX_DRAW_BUFFERS)`).add();const c=16;for(const[x,v]of o){const b=[...v.fragment.matchAll(/uniform\s+(?:highp\s+)?u?sampler2D\s+(\w+)/g)].map(y=>y[1]);b.length>c&&i.error("invalid-setting",`Program '${x}' binds ${b.length} sampler2D uniforms — over the guaranteed WebGL2 floor of ${c} fragment texture units (MAX_TEXTURE_IMAGE_UNITS). Roster: ${b.join(", ")}. Scenes must fit the portability floor (fable-data-rail §5).`).add()}const d=gm(r,e,a.textures),h=vm([...a.uniforms,{name:"u_resolution",type:"vec2",parameterPath:"engine.resolution"},...s.length>1?[{name:"u_picture",type:"int",parameterPath:"renderer.picture",default:0}]:[]]),m=a.parameters,p=bm(s),g=new Map;for(const[x,v]of l){const b=o.get(x);g.set(x,{shaderId:x,blocks:v.map(y=>({origin:y.origin,startLine:y.startLine,endLine:y.endLine})),assembledSource:b?.fragment})}return{id:r,shaders:o,pipeline:d,uniforms:h,parameters:m,exportTargets:p,ldrRecipe:_m(s),sourceMaps:g}}function wm(e,t){const{tenants:n,layout:i}=t.data,r=Vi(e.objects),a=ti(e.objects),s=new Map(t.objects.map(m=>[m.index,m])),o=m=>t.meshes.find(p=>p.ordinal===m).placement,l=r.map((m,p)=>({mesh:m,slot:i.meshes[p]}));a.forEach((m,p)=>{const g=n.batchGeometrySlot[p];g!==null&&(l[g]={mesh:m.prototype,slot:i.meshes[g]})});const u=t.lights.filter(m=>m.mesh!==void 0).map(m=>({geometry:m.mesh.ordinal,placement:o(m.mesh.ordinal),slot:i.meshLights.get(m.mesh.ordinal)})),c=t.instanceBatches.map(m=>{const p=a[m.ordinal],g=i.batches[m.ordinal],x=m.prototype;return{slot:g,localBox:x.backend==="mesh"?{geometry:n.batchGeometrySlot[m.ordinal]}:{box:Pt(x.shapeType,x.parameters)},placements:Array.isArray(p.placements)?p.placements.map(v=>Qt(v)):p.placements,...m.attributeRows!==void 0?{attributes:m.attributeRows.map(v=>({shape:v.shape,values:p.attributes[v.source]}))}:{},...x.backend==="primitive"&&x.record==="params"?{paramsRecord:{type:x.shapeType,parameters:x.parameters}}:{},buildCwbvh:g.cwbvhNodesBase>=0}}),d={layout:i,geometry:l,meshLights:u,batches:c},h=n.table;if(h!==null&&i.sceneTable!==void 0){const m=new Float32Array((h.analytic.length+h.sdf.length)*Ze*4),p=(x,v)=>m.set(v,x*Ze*4);h.analytic.forEach((x,v)=>{const b=s.get(x.sceneIndex);p(v,[h.kindCodes.get(x.type),x.sceneIndex,0,0,...gu(Q(x.type),b.parameters)])}),h.sdf.forEach((x,v)=>{const b=s.get(x.sceneIndex),y=Dn(b.placement);p(h.analytic.length+v,[h.sdfKindCodes.get(x.type),x.sceneIndex,0,0,...vu(Q(x.type),b.parameters,y.q,y.ts)])});const g=h.leaves.map(x=>{if(x.kind===Zt){const v=h.analytic[x.ref];return{...x,box:{box:Pt(v.type,s.get(v.sceneIndex).parameters)}}}if(x.kind===Bn)return{...x,box:{geometry:x.ref,placement:o(x.ref)}};if(x.kind===Jt){const v=h.sdf[x.ref],b=s.get(v.sceneIndex),y=b.placement;return{...x,box:{box:Da(Pt(v.type,b.parameters),w=>Qn(y,w))}}}return{...x,box:{batch:x.ref}}});d.sceneTable={slot:i.sceneTable,records:m,leaves:g}}if(i.lightTree!==void 0){const m=t.lights.map(v=>{const b=Y[v.kind].params.find(y=>y.role==="emission");return{kind:v.kind,values:ai(v),emission:v.values[b.name]}}),p=m.length>0?Sl(m,Jn(m.map(v=>v.kind))):new Float32Array(0),g=m.map((v,b)=>{const y=Y[v.kind],w=y.treeBounds;return{box:w==="data"?{geometry:t.lights[b].mesh.ordinal,placement:o(t.lights[b].mesh.ordinal)}:{box:w(v.values)},power:y.power(v.values)}}),x=n.lightBatches.map(({ordinal:v,count:b})=>{const y=t.instanceBatches.find(P=>P.ordinal===v),w=t.materials[y.materialId].values[Ne],E=Zi(w)?{attribute:{slot:w.attribute.slot,rows:w.attribute.count}}:{constant:zi(w)};if(y.prototype.backend!=="primitive")throw new Error(`sceneData: light-eligible batch ${v} has no primitive prototype`);const $=nn(y.prototype.shapeType);return{batch:v,count:b,kind:$,emission:E}});d.lightTree={slot:i.lightTree,table:p,lights:g,batchLights:x}}if(i.regionMaterials!==void 0&&n.tenants.regionMaterials!==null){const m=[...t.objects,...t.meshes,...t.instanceBatches].sort((p,g)=>p.index-g.index).map(p=>p.materialId);d.regionMaterials={base:i.regionMaterials.base,texels:Math.ceil(n.tenants.regionMaterials.count/4),ids:m}}return d}function Es(e,t){const n=t??new Se("compiler"),i=new Set(e.pipeline.framebuffers.map(a=>a.id)),r=new Map(e.pipeline.framebuffers.map(a=>[a.id,a]));xm(e,n);for(const a of e.pipeline.passes)Em(a,e,r,n);return e.pipeline.postFrame?.swaps&&Sm(e.pipeline.postFrame.swaps,i,r,n),e.exportTargets&&Tm(e.exportTargets,r,n),e.ldrRecipe&&Rm(e,r,n),km(e,n),n}function xm(e,t){(!e.id||e.id.trim()==="")&&t.error("renderer-no-id","CompiledRenderer must have a non-empty id").add(),e.shaders.size===0&&t.error("renderer-no-shaders","CompiledRenderer must have at least one shader").add(),e.pipeline.passes.length===0&&t.error("renderer-no-passes","CompiledRenderer must have at least one render pass").add();const n=e.pipeline.framebuffers.filter(r=>r.type==="screen").length,i=e.pipeline.passes.some(r=>(Array.isArray(r.output)?r.output:[r.output]).some(a=>a==="screen"||a.startsWith("screen:")));(n>1||n===0&&i)&&t.error("pipeline-screen-count",`Pipeline declares ${n} 'screen' framebuffers${i?" but a pass outputs to screen":""} — §9 allows at most one, and exactly one when a pass targets it`).add();for(const r of e.pipeline.framebuffers){if(r.size===void 0)continue;const[a,s]=r.size;r.type==="screen"&&t.error("invalid-pipeline",`Framebuffer '${r.id}': 'screen' cannot have a fixed size`).add(),(!Number.isInteger(a)||!Number.isInteger(s)||a<=0||s<=0)&&t.error("invalid-pipeline",`Framebuffer '${r.id}': size must be positive integers (got [${a}, ${s}])`).add()}}function on(e,t,n,i,r,a){const{bufferId:s,attachment:o}=Ss(t),l=i.get(s);if(l===void 0){a.error(r,`${e} references unknown framebuffer '${t}'`).suggest(`Available framebuffers: ${[...i.keys()].join(", ")}`).add();return}const u=t.replace(/:\d+$/,"");(u.endsWith("_current")||u.endsWith("_previous"))&&l.type!=="double_buffer"&&a.error("buffer-invalid-qualifier",`${e} uses '${t}', but '${s}' is a ${l.type}, not a double_buffer — it has no _current/_previous pair`).add();const c=n??o??0,d=Array.isArray(l.format)?l.format.length:1;(!Number.isInteger(c)||c<0||c>=d)&&a.error("pass-invalid-attachment",`${e} uses attachment ${c} of '${s}', which has ${d}`).add()}function Em(e,t,n,i){t.shaders.has(e.shader)||i.error("pass-invalid-shader",`Pass '${e.id}' references unknown shader '${e.shader}'`).suggest(`Available shaders: ${[...t.shaders.keys()].join(", ")}`).add();const r=Array.isArray(e.output)?e.output:[e.output],a=new Set;for(const s of r)on(`Pass '${e.id}' output`,s,void 0,n,"pass-invalid-output",i),a.add(Ss(s).bufferId);if(r.length>1&&a.size>1&&i.error("pass-mrt-multiple-buffers",`Pass '${e.id}' has MRT outputs spanning multiple framebuffers: ${[...a].join(", ")}`).suggest("All MRT outputs must reference the same base framebuffer").add(),e.inputs?.textures)for(const[s,o]of Object.entries(e.inputs.textures)){if(o.startsWith("extern:")){o.length<=7&&i.error("pass-invalid-texture",`Pass '${e.id}' binds texture '${s}' with an empty extern name`).add();continue}on(`Pass '${e.id}' texture '${s}'`,o,void 0,n,"pass-invalid-texture",i)}}function Sm(e,t,n,i){for(const r of e){if(r.type==="rotate"){i.error("swap-rotate-unsupported","SwapInstruction type 'rotate' is not implemented by the engine yet — temporal history queues are deferred").add();continue}r.type==="swap"&&r.buffers.length!==1&&i.error("swap-not-double-buffer",`Swap instruction lists ${r.buffers.length} buffers — §9 requires exactly one double_buffer per swap`).add();for(const a of r.buffers){t.has(a)||i.error("swap-invalid-buffer",`Swap instruction references unknown buffer '${a}'`).add();const s=n.get(a);s&&r.type==="swap"&&s.type!=="double_buffer"&&i.error("swap-not-double-buffer",`Swap on '${a}' but it's type '${s.type}', not 'double_buffer' — the swap would silently no-op and accumulation would never advance`).add()}}}function Tm(e,t,n){for(const[i,r]of Object.entries(e))on(`Export '${i}'`,r.bufferId,r.attachment,t,"export-invalid-buffer",n)}function Rm(e,t,n){const i=e.ldrRecipe;e.pipeline.passes.some(r=>r.id===i.passId)||n.error("recipe-invalid",`The LDR recipe re-runs pass '${i.passId}', which the pipeline does not have`).add(),on("The LDR recipe output",i.output,void 0,t,"recipe-invalid",n);for(const[r,a]of Object.entries(i.inputs))a.startsWith("extern:")||on(`The LDR recipe input '${r}'`,a,void 0,t,"recipe-invalid",n)}function km(e,t){const n=new Map;for(const i of e.uniforms){const r=n.get(i.uniform),a=i.parameters?.[0]??"computed";r?t.warning("uniform-duplicate",`Uniform '${i.uniform}' is bound multiple times`).suggest(`First bound by '${r}', also bound by '${a}'`).add():n.set(i.uniform,a)}}function Ss(e){let t=e,n;const i=e.lastIndexOf(":");if(i!==-1){const s=e.slice(i+1),o=parseInt(s,10);isNaN(o)||(n=o,t=e.slice(0,i))}const r=t.split("_"),a=r[r.length-1];return a==="current"||a==="previous"?{bufferId:r.slice(0,-1).join("_"),attachment:n}:{bufferId:t,attachment:n}}class Am{compile(t,n){return this.compileScene(t,[n]).renderers[0]}compileScene(t,n){const i=tc(t),r=new Set,a=m=>{for(const p of m.getWarnings())r.add(p.message)};if(n.length===0){const m=new Se("compiler");m.error("missing-required","compileScene needs at least one strategy").add(),m.throwIfErrors()}const s=n.map(m=>m.id),o=s.find((m,p)=>s.indexOf(m)!==p);if(o!==void 0){const m=new Se("compiler");m.error("invalid-setting",`Two strategies share the id '${o}' — renderer ids must be unique within a scene`).add(),m.throwIfErrors()}for(const m of n){const p=new Se("compiler");gd(i,t,m,p),p.throwIfErrors(),a(p)}const l=new Se("compiler"),{reads:u,placed:c,plans:d}=kd(i,t,n,l);return l.throwIfErrors(),a(l),{renderers:n.map((m,p)=>{const g=new Se("compiler"),x=ym(d[p],t,m,g);return g.throwIfErrors(),Es(x,g),g.throwIfErrors(),a(g),x}),dataReads:u,sceneData:wm(t,c),warnings:[...r]}}}const Oi=[512,256];function Ts(e,t){if(t==="octahedral"){const n=e.tableSize?.[1]??Oi[1];return[n,n]}return e.tableSize??Oi}function $m(e,t="equirect"){const n=e.environment;if(n?.type!=="procedural")return null;const[i,r]=Ts(n,t),a=`envbake-${e.id}-${t}`,s=`${a}-bake`,o=["#version 300 es","precision highp float;","precision highp int;","","out vec4 fragColor;","","#define PI 3.14159265359","#define TWO_PI 6.28318530718","// The TABLE is unrotated by definition (rotation is a lookup-time transform) —","// consts shadow BOTH rotation rails the chart files may read (compiler-pass C1:","// the old shim provided only the retired env_rotate_y contract, so the octahedral","// chart — which reads env_rotate_cs/u_envRotCS — failed to compile at bake time):","//   equirect  → u_envRotation (additive angle; 0 = identity)","//   octahedral → env_rotate_cs with u_envRotCS = (cos 0, sin 0) = (1, 0) = identity.","const float u_envRotation = 0.0;","const vec2 u_envRotCS = vec2(1.0, 0.0);","","vec3 env_rotate_cs(vec3 d, vec2 cs) {","    return vec3(cs.x * d.x - cs.y * d.z, d.y, cs.y * d.x + cs.x * d.z);","}","",...an[t].needs.map(l=>l.source),an[t].glsl,"","// gl_FragCoord centers at +0.5, so uv hits texel centers; readback row j then","// corresponds to θ = π(j+½)/H — the exact convention the CPU CDF builder assumes.","void main() {",`    vec2 uv = gl_FragCoord.xy / vec2(${i}.0, ${r}.0);`,"    vec3 dir = env_chart_dir(uv);",`    fragColor = vec4((${n.glsl.source}), 1.0);`,"}"].join(`
`);return{id:a,shaders:new Map([[s,{vertex:`#version 300 es
`+is,fragment:o}]]),pipeline:{framebuffers:[{id:"env_table",type:"texture",format:"rgba32f",size:[i,r]}],passes:[{id:"bake-pass",shader:s,output:"env_table",execution:{type:"once"}}]},uniforms:[],sourceMaps:new Map([[s,{shaderId:s,blocks:[{origin:"generated:env-bake",startLine:1,endLine:o.split(`
`).length}],assembledSource:o}]]),exportTargets:{table:{bufferId:"env_table",format:"float"}}}}function _i(e,t){return t<0||Object.is(t,-0)?-Math.abs(e):Math.abs(e)}function Im(e,t){const n=2*e-1,i=2*t-1,r=Math.abs(n),a=Math.abs(i),s=1-(r+a),l=1-Math.abs(s),u=((l===0?1:(a-r)/l)+1)*Math.PI/4,c=_i(1-l*l,s),d=_i(Math.cos(u),n),h=_i(Math.sin(u),i),m=l*Math.sqrt(Math.max(0,2-l*l));return[d*m,c,h*m]}function Lm(e,t,n,i){const r=new Float32Array(i*i*3);for(let a=0;a<i;a++)for(let s=0;s<i;s++){const o=Im((s+.5)/i,(a+.5)/i),l=Math.atan2(o[2],o[0]),u=Math.acos(Math.min(1,Math.max(-1,o[1]))),c=l/(2*Math.PI)+.5,d=u/Math.PI,h=c*t-.5,m=d*n-.5,p=Math.floor(h),g=Math.floor(m),x=h-p,v=m-g,b=E=>(E%t+t)%t,y=E=>Math.min(n-1,Math.max(0,E)),w=3*(a*i+s);for(let E=0;E<3;E++){const $=(P,q)=>e[3*(y(q)*t+b(P))+E];r[w+E]=(1-x)*(1-v)*$(p,g)+x*(1-v)*$(p+1,g)+(1-x)*v*$(p,g+1)+x*v*$(p+1,g+1)}}return r}const Rs=4096;function Pm(e){return typeof e=="object"&&e!==null&&typeof e.workerError=="string"}class Yr extends Error{}async function ks(e,t,n,i,r){if(typeof Worker>"u")return r();let a,s=!1;try{a=t();const o=a;return await new Promise((l,u)=>{o.onmessage=c=>{Pm(c.data)?u(new Yr(`${e}: ${c.data.workerError}`)):l(c.data)},o.onerror=c=>u(new Error(`${e} worker failed: ${c.message??"script error"}`)),o.postMessage(n,i),s=!0})}catch(o){if(o instanceof Yr||s&&i.length>0)throw o;return console.warn(`${e}: worker unavailable, running on the main thread (page may hitch)`,o),r()}finally{a?.terminate()}}async function Mm(e,t,n,i,r){if(bt(t)<Rs)return vr(e,t,n,i,r);const a={localBox:e,placements:t,...n!==void 0?{attrs:n}:{},...i!==void 0?{paramsRecord:i}:{},buildCwbvh:r};return ks("instance pack",()=>new Worker(new URL(""+new URL("packWorker-BomCeEGW.js",import.meta.url).href,import.meta.url),{type:"module"}),a,[],()=>vr(e,t,n,i,r))}const Dm=48;function Qr(e,t,n){if(n===0)return{nodes:new Float32Array(0),nodeCount:0,trails:new Float32Array(0),maxDepth:0};const i=new Float32Array(8*Wi(n)),r=new Float32Array(4*n),{nodeCount:a,maxDepth:s}=La(e,n,{leafSize:1,weights:t,alwaysSplit:!0,depthCap:Dm,fallback:"sorted-median",emitLeaf:(o,l,u,c,d,h,m,p,g,x,v,b,y)=>{const w=y[l];i[o*8+0]=c,i[o*8+1]=d,i[o*8+2]=h,i[o*8+3]=x,i[o*8+4]=m,i[o*8+5]=p,i[o*8+6]=g,i[o*8+7]=-(w+1),r[w*4]=v,r[w*4+1]=b},emitInternal:(o,l,u,c,d,h,m,p,g,x)=>{i[o*8+0]=c,i[o*8+1]=d,i[o*8+2]=h,i[o*8+3]=x,i[o*8+4]=m,i[o*8+5]=p,i[o*8+6]=g,i[o*8+7]=u}});return{nodes:i,nodeCount:a,trails:r,maxDepth:s}}async function Cm(e,t,n){return n<Rs?Qr(e,t,n):ks("light tree",()=>new Worker(new URL(""+new URL("lightTreeWorker-B9fwJ35c.js",import.meta.url).href,import.meta.url),{type:"module"}),{boxes:e,powers:t,n},[e.buffer,t.buffer],()=>Qr(e,t,n))}async function Nm(e){const{layout:t}=e;if(fi.every(c=>t.totals[c]===0)&&t.totals.nodesq===0)return null;const n=Object.fromEntries(fi.map(c=>[c,Cc(t.totals[c])])),i=t.totals.nodesq>0?Nc(t.totals.nodesq):null,r=new Map,a=e.geometry.map(({mesh:c,slot:d})=>{let h=r.get(c);return h===void 0&&(h=jl(c),r.set(c,h)),ui(n.vertices,d.vbase,c.positions,h.vertexCount),c.normals!==void 0&&ui(n.normals,d.vbase,c.normals,h.vertexCount),c.uvs!==void 0&&Fc(n.uvs,d.vbase,c.uvs,h.vertexCount),qc(n.indices,d.tbase,h.reindexedTriangles,h.triCount),Tt("mesh BLAS nodes",h.nodeCount*2,Xe(h.triCount)),$e(n.nodes,d.nbase,h.nodes.subarray(0,h.nodeCount*8)),h});for(const{geometry:c,placement:d,slot:h}of e.meshLights){const m=a[c],p=gl(e.geometry[c].mesh,d,m.reindexedTriangles);ui(n.vertices,h.wposBase,p.wpos,m.vertexCount),Bc(n.records,h.cdfBase,p.cdf,m.triCount)}const s=await Promise.all(e.batches.map(c=>Mm("geometry"in c.localBox?a[c.localBox.geometry].rootBox:c.localBox.box,c.placements,c.attributes,c.paramsRecord,c.buildCwbvh))),o=s.map((c,d)=>{const{slot:h}=e.batches[d],m=bt(e.batches[d].placements);return $e(n.records,h.placementsBase,c.placements),Tt("instance TLAS nodes",c.nodeCount*2,Xe(m)),$e(n.nodes,h.tlasBase,c.nodes.subarray(0,c.nodeCount*8)),c.attributes!==void 0&&$e(n.records,h.attrsBase,c.attributes),c.cwbvh!==void 0&&i!==null&&(Tt("cwbvh nodes",c.cwbvh.nodeCount*Ca,Na(m)),Oc(i,h.cwbvhNodesBase,c.cwbvh.nodes.subarray(0,c.cwbvh.nodeCount*ki)),$e(n.records,h.cwbvhRecordsBase,c.cwbvh.records)),Ma(c.nodes,c.nodeCount)}),l=c=>"box"in c?c.box:"batch"in c?o[c.batch]:Da(a[c.geometry].rootBox,d=>Qn(c.placement,d));if(e.sceneTable!==void 0){const{slot:c,records:d,leaves:h}=e.sceneTable;$e(n.records,c.analyticBase,d);const m=ql(h.map(g=>l(g.box)),1);Tt("scene TLAS nodes",m.nodeCount*2,Xe(h.length)),$e(n.nodes,c.tlasBase,m.nodes.subarray(0,m.nodeCount*8));const p=new Float32Array(h.length*4);for(let g=0;g<h.length;g++){const x=h[m.order[g]];p[g*4]=x.kind,p[g*4+1]=x.ref}$e(n.records,c.leafListBase,p)}if(e.lightTree!==void 0){const{slot:c,table:d,lights:h,batchLights:m}=e.lightTree;d.length>0&&$e(n.records,c.tableBase,d);const p=h.length+m.reduce((y,w)=>y+w.count,0),g=new Float64Array(6*p),x=new Float64Array(p);h.forEach((y,w)=>{const E=l(y.box);g.set(E.min,6*w),g.set(E.max,6*w+3),x[w]=y.power});let v=h.length;for(const{batch:y,count:w,kind:E,emission:$}of m){const P=Y[E],q=P.treeBounds;if(typeof q!="function")throw new Error(`sceneData: batch light kind '${E}' has no treeBounds function`);const z=s[y].placements,F=s[y].attributes,V=[0,0,0],W="constant"in $?[...$.constant]:[0,0,0],A={center:V,radius:0,radiance:W};for(let C=0;C<w;C++){if(V[0]=z[4*C],V[1]=z[4*C+1],V[2]=z[4*C+2],A.radius=z[4*C+3],"attribute"in $&&F!==void 0){const _=za(C,$.attribute.slot,$.attribute.rows)*4;W[0]=F[_],W[1]=F[_+1],W[2]=F[_+2]}const f=q(A);g.set(f.min,6*v),g.set(f.max,6*v+3),x[v]=P.power(A),v++}}const b=await Cm(g,x,p);Tt("light tree nodes",b.nodeCount*2,Xe(p)),$e(n.nodes,c.treeBase,b.nodes.subarray(0,b.nodeCount*8)),$e(n.records,c.trailsBase,b.trails)}if(e.regionMaterials!==void 0){const{base:c,texels:d,ids:h}=e.regionMaterials;Tt("region-material ids",Math.ceil(h.length/4),d);const m=new Float32Array(d*4);m.set(h),$e(n.records,c,m)}const u={};for(const c of fi)t.totals[c]>0&&(u[c]=n[c]);return{channels:u,nodesq:i}}class Om{gl;width;height;renderers;activeRenderer=null;constructor(t){this.gl=t,this.width=t.canvas.width,this.height=t.canvas.height,this.renderers=new Map,this.enableRequiredExtensions()}enableRequiredExtensions(){if(!this.gl.getExtension("EXT_color_buffer_float"))throw new Error("EXT_color_buffer_float extension required for HDR rendering")}loadRenderer(t,n){if(this.renderers.has(t)){console.log(`Reusing resources for renderer '${t}'`);return}console.log(`Creating resources for renderer '${t}'`);const i=new Map;for(const r of n.framebuffers){const a=this._createFramebufferResource(r);i.set(r.id,a),r.type==="double_buffer"&&this._clearFramebuffers(a)}this.renderers.set(t,i)}selectRenderer(t){if(!this.renderers.has(t))throw new Error(`Renderer not loaded: ${t}`);this.activeRenderer=t,console.log(`Switched to renderer '${t}'`)}getFramebuffer(t){const{baseId:n,qualifier:i}=this._parseId(t),r=this._getActiveResource(n);if(r.config.type==="screen")return null;if(r.config.type==="double_buffer"){const a=this._resolveIndex(r,i);return r.framebuffers[a]}return r.framebuffers[0]}getTexture(t){const{baseId:n,qualifier:i,attachment:r}=this._parseId(t),a=this._getActiveResource(n);if(a.config.type==="screen")throw new Error("Cannot get texture for screen framebuffer");if(r>=a.textures.length)throw new Error(`Attachment ${r} out of range for '${n}' (has ${a.textures.length} attachment(s))`);const s=a.config.type==="double_buffer"?this._resolveIndex(a,i):0;return a.textures[r][s]}executeSwap(t){if(t.type==="swap")for(const n of t.buffers){const i=this._getActiveResource(n);i.config.type==="double_buffer"&&(i.currentIndex=1-i.currentIndex)}else if(t.type==="rotate")throw new Error("Rotate swap not yet implemented")}resize(t,n){if(t===this.width&&n===this.height){console.log("Resize called but dimensions unchanged, skipping");return}console.log(`Resizing buffers: ${this.width}×${this.height} → ${t}×${n}`);const i=this.renderers.size;this.width=t,this.height=n;for(const r of this.renderers.values())for(const a of r.values())a.config.type!=="screen"&&a.config.size===void 0&&this._resizeTextures(a);console.log(`Resized ${i} renderer(s) - accumulation reset for all`)}getBufferSize(t){const{baseId:n}=this._parseId(t),i=this._getActiveResource(n);return i?.config.size?i.config.size:[this.width,this.height]}handleContextLoss(){console.warn("WebGL context lost - all GPU resources invalidated"),this.renderers.clear(),this.activeRenderer=null}unloadRenderer(t){const n=this.renderers.get(t);if(!n)return;const i=this.gl;for(const r of n.values()){for(const a of r.framebuffers)a&&i.deleteFramebuffer(a);for(const a of r.textures)for(const s of a)s&&i.deleteTexture(s)}this.renderers.delete(t),this.activeRenderer===t&&(this.activeRenderer=null)}cleanup(){for(const t of[...this.renderers.keys()])this.unloadRenderer(t)}clearBuffer(t){const{baseId:n}=this._parseId(t),i=this._getActiveResource(n);if(i.config.type==="screen"){const r=this.gl;r.bindFramebuffer(r.FRAMEBUFFER,null),r.clearColor(0,0,0,0),r.clear(r.COLOR_BUFFER_BIT);return}this._clearFramebuffers(i)}clearAllBuffers(){if(!this.activeRenderer)return;const t=this.renderers.get(this.activeRenderer);if(t)for(const n of t.values())n.config.type!=="screen"&&this._clearFramebuffers(n)}_createFramebufferResource(t){const n=this.gl;if(t.type==="screen")return{config:t,formats:[],framebuffers:[],textures:[],currentIndex:0};const i=Array.isArray(t.format)?t.format:[t.format||"rgba8"],r=i.length>1,a=t.type==="double_buffer"?2:1;if(r){const l=n.getParameter(n.MAX_DRAW_BUFFERS);if(i.length>l)throw new Error(`MRT attachment count (${i.length}) exceeds MAX_DRAW_BUFFERS (${l})`)}const s=[];for(let l=0;l<i.length;l++){const u=[];for(let c=0;c<a;c++)u.push(this._createTexture(i[l],t.size));s.push(u)}const o=[];for(let l=0;l<a;l++){const u=s.map(c=>c[l]);o.push(this._createFramebuffer(u,r))}return{config:t,formats:i,framebuffers:o,textures:s,currentIndex:0}}_createTexture(t,n){const i=this.gl,r=i.createTexture();if(!r)throw new Error("Failed to create texture");return i.bindTexture(i.TEXTURE_2D,r),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MIN_FILTER,i.NEAREST),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_MAG_FILTER,i.NEAREST),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_S,i.CLAMP_TO_EDGE),i.texParameteri(i.TEXTURE_2D,i.TEXTURE_WRAP_T,i.CLAMP_TO_EDGE),this._allocateTextureStorage(r,t,n),i.bindTexture(i.TEXTURE_2D,null),r}_allocateTextureStorage(t,n,i){const r=this.gl,a=i?.[0]??this.width,s=i?.[1]??this.height;switch(r.bindTexture(r.TEXTURE_2D,t),n){case"rgba32f":r.texImage2D(r.TEXTURE_2D,0,r.RGBA32F,a,s,0,r.RGBA,r.FLOAT,null);break;case"rgba16f":r.texImage2D(r.TEXTURE_2D,0,r.RGBA16F,a,s,0,r.RGBA,r.HALF_FLOAT,null);break;case"rgba8":r.texImage2D(r.TEXTURE_2D,0,r.RGBA8,a,s,0,r.RGBA,r.UNSIGNED_BYTE,null);break;case"r32f":r.texImage2D(r.TEXTURE_2D,0,r.R32F,a,s,0,r.RED,r.FLOAT,null);break;default:throw new Error(`Unsupported texture format: ${n}`)}}_createFramebuffer(t,n){const i=this.gl,r=i.createFramebuffer();if(!r)throw new Error("Failed to create framebuffer");i.bindFramebuffer(i.FRAMEBUFFER,r);for(let s=0;s<t.length;s++)i.framebufferTexture2D(i.FRAMEBUFFER,i.COLOR_ATTACHMENT0+s,i.TEXTURE_2D,t[s],0);if(n){const s=t.map((o,l)=>i.COLOR_ATTACHMENT0+l);i.drawBuffers(s)}const a=i.checkFramebufferStatus(i.FRAMEBUFFER);if(a!==i.FRAMEBUFFER_COMPLETE)throw new Error(`Framebuffer incomplete: ${this._getFramebufferStatus(a)}`);return i.bindFramebuffer(i.FRAMEBUFFER,null),r}_clearFramebuffers(t){const n=this.gl;for(const i of t.framebuffers)n.bindFramebuffer(n.FRAMEBUFFER,i),n.clearColor(0,0,0,0),n.clear(n.COLOR_BUFFER_BIT);n.bindFramebuffer(n.FRAMEBUFFER,null)}_getFramebufferStatus(t){const n=this.gl;switch(t){case n.FRAMEBUFFER_INCOMPLETE_ATTACHMENT:return"INCOMPLETE_ATTACHMENT";case n.FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT:return"MISSING_ATTACHMENT";case n.FRAMEBUFFER_INCOMPLETE_DIMENSIONS:return"INCOMPLETE_DIMENSIONS";case n.FRAMEBUFFER_UNSUPPORTED:return"UNSUPPORTED";default:return`Unknown (${t})`}}_resizeTextures(t){const n=this.gl;for(let i=0;i<t.textures.length;i++)for(let r=0;r<t.textures[i].length;r++)this._allocateTextureStorage(t.textures[i][r],t.formats[i]);for(const i of t.framebuffers){n.bindFramebuffer(n.FRAMEBUFFER,i);const r=n.checkFramebufferStatus(n.FRAMEBUFFER);if(r!==n.FRAMEBUFFER_COMPLETE)throw new Error(`Framebuffer incomplete after resize: ${this._getFramebufferStatus(r)}`)}n.bindFramebuffer(n.FRAMEBUFFER,null)}_getActiveResource(t){if(!this.activeRenderer)throw new Error("No active renderer");const n=this.renderers.get(this.activeRenderer);if(!n)throw new Error(`Renderer not found: ${this.activeRenderer}`);const i=n.get(t);if(!i)throw new Error(`Resource not found: ${t}`);return i}_parseId(t){return Fm(t)}_resolveIndex(t,n){return Bm(t.currentIndex,n)}}function Fm(e){let t=e,n=0;const i=e.lastIndexOf(":");if(i!==-1){const s=parseInt(e.substring(i+1),10);isNaN(s)||(n=s,t=e.substring(0,i))}const r=t.split("_"),a=r[r.length-1];return a==="current"||a==="previous"?{baseId:r.slice(0,-1).join("_"),qualifier:a,attachment:n}:{baseId:t,qualifier:null,attachment:n}}function Bm(e,t){return t==="previous"?1-e:e}const Zr="extern:";class qm{gl;resourceManager;textureRegistry;parameterManager=null;programs;profiler=null;drawBuffersCache=new Map;uniformLocationCache=new WeakMap;constructor(t,n,i=null){this.gl=t,this.resourceManager=n,this.textureRegistry=i,this.programs=new Map}setParameterManager(t){this.parameterManager=t}setProfiler(t){this.profiler=t}loadShaders(t){for(const[n,i]of t)try{const r=this._compileAndLinkProgram(i.vertex,i.fragment,n),a=this.programs.get(n);a&&this.gl.deleteProgram(a),this.programs.set(n,r)}catch(r){throw new Error(`Failed to compile shader '${n}': ${r}`)}}validateShaders(t){for(const[n,i]of t){let r;try{r=this._compileAndLinkProgram(i.vertex,i.fragment,n)}catch(a){throw new Error(`Failed to compile shader '${n}': ${a}`)}finally{r&&this.gl.deleteProgram(r)}}}unloadShaders(t){for(const n of t){const i=this.programs.get(n);i&&(this.gl.deleteProgram(i),this.programs.delete(n))}}setActivePipeline(t){this.drawBuffersCache.clear();for(const n of t.passes){const i=Array.isArray(n.output)?n.output:[n.output];i.length>1&&this.drawBuffersCache.set(n.id,this._computeDrawBuffers(i))}}executePass(t,n){const i=this.gl,r=this.programs.get(t.shader);if(!r)throw new Error(`Shader not found: ${t.shader}`);const a=Array.isArray(t.output)?t.output:[t.output],s=this.resourceManager.getFramebuffer(a[0]);i.bindFramebuffer(i.FRAMEBUFFER,s);const[o,l]=this.resourceManager.getBufferSize(a[0]);if(i.viewport(0,0,o,l),a.length>1){const u=this.drawBuffersCache.get(t.id);u?i.drawBuffers(u):i.drawBuffers(this._computeDrawBuffers(a))}t.execution.clearBeforeRender&&i.clear(i.COLOR_BUFFER_BIT),i.useProgram(r),this.parameterManager&&this.parameterManager.setUniformsForShader(t.shader,n),t.inputs?.textures&&this._bindTextures(r,t.inputs.textures),i.drawArrays(i.TRIANGLES,0,3)}executePipeline(t,n){this.profiler&&this.profiler.update();for(const i of t.passes){if(this.profiler&&this.profiler.beginPass(i.id),i.execution.type==="once")this.executePass(i,n);else if(i.execution.type==="loop"){const r=i.execution.iterations||1;for(let a=0;a<r;a++)this.executePass(i,n)}this.profiler&&this.profiler.endPass(i.id)}if(t.postFrame?.swaps)for(const i of t.postFrame.swaps)this.resourceManager.executeSwap(i)}getProgram(t){return this.programs.get(t)}invalidate(){this.programs.clear(),this.drawBuffersCache.clear()}cleanup(){const t=this.gl;for(const n of this.programs.values())t.deleteProgram(n);this.programs.clear(),this.drawBuffersCache.clear()}_compileAndLinkProgram(t,n,i){const r=this.gl,a=this._compileShader(t,r.VERTEX_SHADER,`${i} vertex`),s=this._compileShader(n,r.FRAGMENT_SHADER,`${i} fragment`),o=r.createProgram();if(!o)throw new Error(`Failed to create program: ${i}`);if(r.attachShader(o,a),r.attachShader(o,s),r.linkProgram(o),!r.getProgramParameter(o,r.LINK_STATUS)){const l=r.getProgramInfoLog(o);throw r.deleteProgram(o),new Error(`Program link failed: ${l}`)}return r.deleteShader(a),r.deleteShader(s),o}_compileShader(t,n,i){const r=this.gl,a=r.createShader(n);if(!a)throw new Error(`Failed to create shader: ${i}`);if(r.shaderSource(a,t),r.compileShader(a),!r.getShaderParameter(a,r.COMPILE_STATUS)){const s=r.getShaderInfoLog(a);throw r.deleteShader(a),new Error(`Shader compilation failed (${i}): ${s}`)}return a}_bindTextures(t,n){const i=this.gl;let r=0;for(const[a,s]of Object.entries(n)){let o;if(s.startsWith(Zr)){const u=s.slice(Zr.length),c=this.textureRegistry?.get(u);if(!c)throw new Error(`Extern texture '${u}' (input '${a}') is not registered — load it before rendering (registered: ${this.textureRegistry?.names().join(", ")||"none"})`);o=c}else o=this.resourceManager.getTexture(s);i.activeTexture(i.TEXTURE0+r),i.bindTexture(i.TEXTURE_2D,o);const l=this._uniformLocation(t,a);l&&i.uniform1i(l,r),r++}}_uniformLocation(t,n){let i=this.uniformLocationCache.get(t);return i||(i=new Map,this.uniformLocationCache.set(t,i)),i.has(n)||i.set(n,this.gl.getUniformLocation(t,n)),i.get(n)}_computeDrawBuffers(t){return zm(t,this.gl.COLOR_ATTACHMENT0)}}function zm(e,t){const n=[];for(const i of e){const r=i.lastIndexOf(":");let a=0;if(r!==-1){const s=parseInt(i.substring(r+1),10);isNaN(s)||(a=s)}n.push(a)}return[...n].sort((i,r)=>i-r).map(i=>t+i)}function jm(e,t,n,i){i?Um(e,t,n,i):As(e,t,n)}function Gm(e,t,n){return e===t?!0:e==null||t==null?!1:n?Hm(e,t,n):Fi(e,t)}function Um(e,t,n,i){switch(i){case"float":e.uniform1f(t,n);break;case"float[]":e.uniform1fv(t,n);break;case"int":e.uniform1i(t,n);break;case"bool":e.uniform1i(t,n?1:0);break;case"vec2":e.uniform2fv(t,n);break;case"vec3":e.uniform3fv(t,n);break;case"vec4":e.uniform4fv(t,n);break;case"mat3":e.uniformMatrix3fv(t,!1,n);break;case"mat4":e.uniformMatrix4fv(t,!1,n);break;case"sampler2D":case"samplerCube":e.uniform1i(t,n);break;default:console.warn(`Unknown uniform type: ${i}`),As(e,t,n)}}function As(e,t,n){if(typeof n=="number")e.uniform1f(t,n);else if(typeof n=="boolean")e.uniform1i(t,n?1:0);else if(Array.isArray(n)||n instanceof Float32Array)switch(n.length){case 2:e.uniform2fv(t,n);break;case 3:e.uniform3fv(t,n);break;case 4:e.uniform4fv(t,n);break;case 9:e.uniformMatrix3fv(t,!1,n);break;case 16:e.uniformMatrix4fv(t,!1,n);break}}function Hm(e,t,n){switch(n){case"float":return e===t;case"float[]":return Fi(e,t);case"int":case"bool":return e===t;case"vec2":return Vt(e,t,2);case"vec3":return Vt(e,t,3);case"vec4":return Vt(e,t,4);case"mat3":return Vt(e,t,9);case"mat4":return Vt(e,t,16);case"sampler2D":case"samplerCube":return e===t;default:return Fi(e,t)}}function Fi(e,t){if((Array.isArray(e)||ArrayBuffer.isView(e))&&(Array.isArray(t)||ArrayBuffer.isView(t))){const n=e,i=t;if(n.length!==i.length)return!1;for(let r=0;r<n.length;r++)if(n[r]!==i[r])return!1;return!0}return!1}function Vt(e,t,n){if(!e||!t||e.length!==n||t.length!==n)return!1;for(let i=0;i<n;i++)if(e[i]!==t[i])return!1;return!0}class Wm{gl;programs=new Map;bindings=[];uniformLocations=new Map;parameterToBindings=new Map;uniformValueCache=new Map;inputSnapshots=new Map;computedValues=new Map;updateStats={total:0,skipped:0,closuresRun:0,closuresSkipped:0};constructor(t){this.gl=t}initialize(t,n){this.programs=t,this.bindings=n,this._buildParameterToBindings(),this._cacheAllUniformLocations(),this.uniformValueCache.clear(),this.inputSnapshots.clear(),this.computedValues.clear(),this.updateStats={total:0,skipped:0,closuresRun:0,closuresSkipped:0}}setUniformsForShader(t,n){const i=this.programs.get(t);if(i){this.gl.useProgram(i);for(const r of this.bindings){const s=this.uniformLocations.get(r.uniform)?.get(t);if(!s)continue;const o={};for(const m of r.parameters)o[m]=n[m];let l;const u=this.inputSnapshots.get(r.uniform);u!==void 0&&!Vm(u,o)?(l=this.computedValues.get(r.uniform),this.updateStats.closuresSkipped++):(l=r.compute(o),this.inputSnapshots.set(r.uniform,Xm(o)),this.computedValues.set(r.uniform,Array.isArray(l)||ArrayBuffer.isView(l)?l.slice():l),this.updateStats.closuresRun++);const c=`${t}:${r.uniform}`,d=this.uniformValueCache.get(c);if(Gm(d,l,r.type)){this.updateStats.skipped++;continue}const h=Array.isArray(l)||ArrayBuffer.isView(l)?l.slice():l;this.uniformValueCache.set(c,h),jm(this.gl,s,l,r.type),this.updateStats.total++}}}clearCache(){this.uniformValueCache.clear(),this.inputSnapshots.clear(),this.computedValues.clear(),this.updateStats={total:0,skipped:0,closuresRun:0,closuresSkipped:0}}reset(){this.programs.clear(),this.bindings=[],this.uniformLocations.clear(),this.parameterToBindings.clear(),this.uniformValueCache.clear(),this.inputSnapshots.clear(),this.computedValues.clear(),this.updateStats={total:0,skipped:0,closuresRun:0,closuresSkipped:0}}getCacheStats(){const t=this.updateStats.total+this.updateStats.skipped;return{total:this.updateStats.total,skipped:this.updateStats.skipped,skipRate:t>0?this.updateStats.skipped/t:0}}getParameterBindings(){const t=new Map;for(const[n,i]of this.parameterToBindings)t.set(n,Array.from(i).map(r=>r.uniform));return t}_buildParameterToBindings(){this.parameterToBindings.clear();for(const t of this.bindings)for(const n of t.parameters)this.parameterToBindings.has(n)||this.parameterToBindings.set(n,new Set),this.parameterToBindings.get(n).add(t)}_cacheAllUniformLocations(){this.uniformLocations.clear();const t=new Set;for(const n of this.bindings){const i=new Map;for(const[r,a]of this.programs){const s=this.gl.getUniformLocation(a,n.uniform);s&&(i.set(r,s),t.add(n.uniform))}this.uniformLocations.set(n.uniform,i)}for(const n of this.bindings)t.has(n.uniform)||console.warn(`Uniform '${n.uniform}' not found in any shader (may be optimized out or misspelled)`)}}function Vm(e,t){for(const n in t){const i=e[n],r=t[n];if(i!==r){if((Array.isArray(i)||ArrayBuffer.isView(i))&&(Array.isArray(r)||ArrayBuffer.isView(r))){const a=i,s=r;if(a.length!==s.length)return!0;for(let o=0;o<a.length;o++)if(a[o]!==s[o])return!0;continue}return!0}}return!1}function Xm(e){const t={};for(const[n,i]of Object.entries(e))t[n]=Array.isArray(i)||ArrayBuffer.isView(i)?i.slice():i;return t}class Km{gl;enabled=!1;passStartTime=new Map;timings=new Map;smoothedTimings=new Map;smoothingFactor=.3;floatBuffer=new Float32Array(4);byteBuffer=new Uint8Array(4);constructor(t){this.gl=t}enable(){return this.enabled=!0,console.log("GPU profiling enabled"),!0}disable(){this.enabled=!1}beginPass(t){this.enabled&&this.passStartTime.set(t,performance.now())}endPass(t){if(!this.enabled)return;const n=this.gl,i=n.getParameter(n.IMPLEMENTATION_COLOR_READ_FORMAT),r=n.getParameter(n.IMPLEMENTATION_COLOR_READ_TYPE);n.readPixels(0,0,1,1,i,r,r===n.FLOAT?this.floatBuffer:this.byteBuffer);const a=this.passStartTime.get(t);if(a===void 0)return;const s=performance.now()-a;this.passStartTime.delete(t),this.timings.set(t,s);const o=this.smoothedTimings.get(t)??s;this.smoothedTimings.set(t,o+(s-o)*this.smoothingFactor)}update(){}getPassTiming(t){return this.smoothedTimings.get(t)??null}getRawPassTiming(t){return this.timings.get(t)??null}getAllTimings(){return new Map(this.smoothedTimings)}isEnabled(){return this.enabled}reset(){this.timings.clear(),this.smoothedTimings.clear(),this.passStartTime.clear()}}class Ym{gl;textures=new Map;constructor(t){this.gl=t}handleContextLoss(){this.textures.clear()}register(t,n){const i=this.textures.get(t);i&&this.gl.deleteTexture(i),this.textures.set(t,n)}get(t){return this.textures.get(t)}has(t){return this.textures.has(t)}names(){return[...this.textures.keys()]}dispose(){for(const t of this.textures.values())this.gl.deleteTexture(t);this.textures.clear()}}class Kn{gl;constructor(t){if(this.gl=t,!t.getExtension("EXT_color_buffer_float"))throw new Error("Float textures required but not supported")}createR32F(t,n,i=1){if(t.length!==n*i)throw new Error(`Data size mismatch: expected ${n*i}, got ${t.length}`);const r=this.gl.createTexture();if(!r)throw new Error("Failed to create texture");return this.gl.bindTexture(this.gl.TEXTURE_2D,r),this.gl.texImage2D(this.gl.TEXTURE_2D,0,this.gl.R32F,n,i,0,this.gl.RED,this.gl.FLOAT,t),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MIN_FILTER,this.gl.NEAREST),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MAG_FILTER,this.gl.NEAREST),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_S,this.gl.CLAMP_TO_EDGE),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_T,this.gl.CLAMP_TO_EDGE),this.gl.bindTexture(this.gl.TEXTURE_2D,null),r}createRGB32F(t,n,i){if(t.length!==n*i*3)throw new Error(`Data size mismatch: expected ${n*i*3}, got ${t.length}`);const r=this.gl.createTexture();if(!r)throw new Error("Failed to create texture");this.gl.bindTexture(this.gl.TEXTURE_2D,r),this.gl.texImage2D(this.gl.TEXTURE_2D,0,this.gl.RGB32F,n,i,0,this.gl.RGB,this.gl.FLOAT,t);const s=this.gl.getExtension("OES_texture_float_linear")?this.gl.LINEAR:this.gl.NEAREST;return this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MIN_FILTER,s),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MAG_FILTER,s),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_S,this.gl.REPEAT),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_T,this.gl.CLAMP_TO_EDGE),this.gl.bindTexture(this.gl.TEXTURE_2D,null),r}createRGBA32F(t,n,i){if(t.length!==n*i*4)throw new Error(`Data size mismatch: expected ${n*i*4}, got ${t.length}`);const r=this.gl.createTexture();if(!r)throw new Error("Failed to create texture");return this.gl.bindTexture(this.gl.TEXTURE_2D,r),this.gl.texImage2D(this.gl.TEXTURE_2D,0,this.gl.RGBA32F,n,i,0,this.gl.RGBA,this.gl.FLOAT,t),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MIN_FILTER,this.gl.NEAREST),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MAG_FILTER,this.gl.NEAREST),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_S,this.gl.CLAMP_TO_EDGE),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_T,this.gl.CLAMP_TO_EDGE),this.gl.bindTexture(this.gl.TEXTURE_2D,null),r}createRGBA32UI(t,n,i){if(t.length!==n*i*4)throw new Error(`Data size mismatch: expected ${n*i*4}, got ${t.length}`);const r=this.gl.createTexture();if(!r)throw new Error("Failed to create texture");return this.gl.bindTexture(this.gl.TEXTURE_2D,r),this.gl.texImage2D(this.gl.TEXTURE_2D,0,this.gl.RGBA32UI,n,i,0,this.gl.RGBA_INTEGER,this.gl.UNSIGNED_INT,t),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MIN_FILTER,this.gl.NEAREST),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_MAG_FILTER,this.gl.NEAREST),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_S,this.gl.CLAMP_TO_EDGE),this.gl.texParameteri(this.gl.TEXTURE_2D,this.gl.TEXTURE_WRAP_T,this.gl.CLAMP_TO_EDGE),this.gl.bindTexture(this.gl.TEXTURE_2D,null),r}}class Qm{static parse(t){const n=new Uint8Array(t),i=this.parseHeader(n),r=this.decompressRLE(n,i.dataOffset,i.width,i.height),a=this.rgbeToFloat(r,i.width,i.height);return{width:i.width,height:i.height,data:a}}static parseHeader(t){let n=0,i=0,r=0;for(;n<t.length;){let a="";for(;n<t.length&&t[n]!==10;)a+=String.fromCharCode(t[n++]);n++;const s=a.match(/-Y (\d+) \+X (\d+)/);if(s){r=parseInt(s[1]),i=parseInt(s[2]);break}}if(i===0||r===0)throw new Error("Failed to parse HDR dimensions");return{width:i,height:r,dataOffset:n}}static decompressRLE(t,n,i,r){const a=new Uint8Array(i*r*4);let s=0;for(let o=0;o<r;o++){if(t[n]!==2||t[n+1]!==2){for(let c=0;c<i*4;c++)a[s++]=t[n++];continue}const l=t[n+2]<<8|t[n+3];if(l!==i)throw new Error(`Scanline width mismatch: ${l} vs ${i}`);n+=4;const u=new Uint8Array(i*4);for(let c=0;c<4;c++){let d=c*i,h=(c+1)*i;for(;d<h;){if(n>=t.length)throw new Error("Corrupt HDR: RLE data ended mid-scanline");const m=t[n++];if(m>128){const p=m-128,g=t[n++];for(let x=0;x<p&&d<h;x++)u[d++]=g}else{const p=m;if(p===0)throw new Error("Corrupt HDR: zero-length RLE literal run");for(let g=0;g<p&&d<h;g++){if(n>=t.length)throw new Error("Corrupt HDR: RLE data ended mid-scanline");u[d++]=t[n++]}}}}for(let c=0;c<i;c++)a[s++]=u[c],a[s++]=u[c+i],a[s++]=u[c+i*2],a[s++]=u[c+i*3]}return a}static rgbeToFloat(t,n,i){const r=new Float32Array(n*i*3);let a=0,s=0;for(let o=0;o<n*i;o++){const l=t[a++],u=t[a++],c=t[a++],d=t[a++],h=d===0?0:Math.pow(2,d-136);r[s++]=l*h,r[s++]=u*h,r[s++]=c*h}return r}}function Zm(e,t,n,i={}){const r=i.blur??!0,a=i.chart??"equirect",s=i.compensation??!1;if(e.some(g=>!Number.isFinite(g)||g<0))throw new Error("Environment RGB samples must be finite and nonnegative");let o=new Float32Array(t*n);for(let g=0;g<n;++g)for(let x=0;x<t;++x){const v=3*(g*t+x),b=e[v],y=e[v+1],w=e[v+2];o[g*t+x]=.2126*b+.7152*y+.0722*w}if(r){const g=new Float32Array(t*n),x=a==="equirect";for(let v=0;v<n;++v)for(let b=0;b<t;++b){let y=0,w=0;for(let E=-1;E<=1;++E){const $=Math.min(n-1,Math.max(0,v+E));for(let P=-1;P<=1;++P){const q=x?(b+P+t)%t:Math.min(t-1,Math.max(0,b+P)),z=(E===0?2:1)*(P===0?2:1);y+=z*o[$*t+q],w+=z}}g[v*t+b]=y/w}o=g}const l=g=>a==="octahedral"?4*Math.PI/(t*n):2*Math.PI/t*(Math.PI/n)*Math.sin(Math.PI*(g+.5)/n);if(s){let g=0,x=0;for(let b=0;b<n;++b){const y=l(b);for(let w=0;w<t;++w)g+=o[b*t+w]*y,x+=y}const v=x>0?g/x:0;for(let b=0;b<o.length;++b)o[b]=Math.max(0,o[b]-v)}const u=new Float32Array(t*n),c=new Float32Array(n),d=new Float64Array(n);let h=0;const m=Math.PI;for(let g=0;g<n;++g){const x=m*(g+.5)/n,v=a==="octahedral"?1:Math.sin(x);let b=0;for(let w=0;w<t;++w)b+=Math.max(0,o[g*t+w])*v;d[g]=b;let y=0;for(let w=0;w<t;++w)y+=Math.max(0,o[g*t+w])*v,u[g*t+w]=b>0?y/b:0;h+=b}let p=0;for(let g=0;g<n;++g)p+=d[g],c[g]=h>0?p/h:0;return{condCDF:u,margCDF:c,totalWeight:h}}function $s(e,t,n,i,r,a,s={}){const{condCDF:o,margCDF:l,totalWeight:u}=Zm(n,i,r,s),c=new Kn(e);return t.register(a.cond,c.createR32F(o,i,r)),t.register(a.marg,c.createR32F(l,1,r)),{texNames:{cond:a.cond,marg:a.marg,map:a.map},size:[i,r],totalWeight:u,cdf:{cond:o,marg:l}}}const me={reset:"\x1B[0m",bold:"\x1B[1m",dim:"\x1B[2m",cyan:"\x1B[36m",white:"\x1B[37m",brightRed:"\x1B[91m",brightYellow:"\x1B[93m",brightBlue:"\x1B[94m",brightCyan:"\x1B[96m"},oe={topLeft:"╭",bottomLeft:"╰",horizontal:"─",vertical:"│",arrow:">"};function Jr(e,t){if(!t)return"";switch(e){case"error":return me.brightRed;case"warning":return me.brightYellow;case"info":return me.brightBlue;case"hint":return me.brightCyan;default:return me.white}}function Jm(e){return e.toUpperCase()}class ln{useColor;contextLines;constructor(t){this.useColor=t?.useColor??!0,this.contextLines=t?.contextLines??2}formatDiagnostic(t){const n=[],i=Jr(t.severity,this.useColor),r=this.useColor?me.reset:"",a=this.useColor?me.dim:"",s=this.useColor?me.bold:"",o=Jm(t.severity);if(n.push(`${i}${oe.topLeft}${oe.horizontal} ${s}${o}${r}${i} ${t.code}: ${t.message}${r}`),n.push(`${i}${oe.vertical}${r}`),t.location){const u=t.location;let c="";if(u.file&&(c+=u.file),u.line&&(c+=`:${u.line}`),u.column&&(c+=`:${u.column}`),c&&(n.push(`${i}${oe.vertical}${r}  ${a}${c}${r}`),n.push(`${i}${oe.vertical}${r}`)),u.sourceText){const d=this.formatSourceSnippet(t);for(const h of d)n.push(`${i}${oe.vertical}${r}${h}`);n.push(`${i}${oe.vertical}${r}`)}if(u.originalLocation){const d=u.originalLocation;let h=`  ${a}From: ${d.source}`;d.path&&d.path.length>0&&(h+=` (${d.path.join(".")})`),h+=r,n.push(`${i}${oe.vertical}${r}${h}`),n.push(`${i}${oe.vertical}${r}`)}}if(t.suggestions&&t.suggestions.length>0){for(const u of t.suggestions){const c=this.useColor?me.cyan:"";n.push(`${i}${oe.vertical}${r}  ${c}${u.message}${r}`)}n.push(`${i}${oe.vertical}${r}`)}if(t.relatedInfo&&t.relatedInfo.length>0){n.push(`${i}${oe.vertical}${r}  ${a}Related:${r}`);for(const u of t.relatedInfo){const c=u.location;let d=`    - ${u.message}`;c?.file&&(d+=` (${c.file}:${c.line})`),n.push(`${i}${oe.vertical}${r}${a}${d}${r}`)}n.push(`${i}${oe.vertical}${r}`)}return n.push(`${i}${oe.bottomLeft}${oe.horizontal.repeat(50)}${r}`),n.join(`
`)}formatBag(t){const n=t.getSorted();if(n.length===0)return"";const i=[];for(const r of n)i.push(this.formatDiagnostic(r)),i.push("");return i.push(this.formatSummary(t)),i.join(`
`)}formatSummary(t){const n=t.count("error"),i=t.count("warning"),r=[];if(n>0){const a=this.useColor?me.brightRed:"",s=this.useColor?me.reset:"";r.push(`${a}${n} error${n!==1?"s":""}${s}`)}if(i>0){const a=this.useColor?me.brightYellow:"",s=this.useColor?me.reset:"";r.push(`${a}${i} warning${i!==1?"s":""}${s}`)}if(r.length===0){const a=this.useColor?me.cyan:"",s=this.useColor?me.reset:"";return`${a}No issues found.${s}`}return r.join(", ")}formatSourceSnippet(t){const n=t.location;if(!n||!n.sourceText)return[];const i=[],r=n.sourceText.split(`
`),a=n.line,s=n.column??1,o=Math.max(1,a-this.contextLines),l=Math.min(r.length,a+this.contextLines),u=String(l).length,c=this.useColor?me.dim:"",d=this.useColor?me.reset:"",h=Jr(t.severity,this.useColor);for(let m=o;m<=l;m++){const p=r[m-1]??"",g=String(m).padStart(u);if(m===a){if(i.push(`  ${h}${oe.arrow}${d} ${c}${g}${d} ${oe.vertical}     ${p}`),s>0){const v=" ".repeat(s-1+5),b="^",y=this.guessPointerLength(p,s),w=b.repeat(y);i.push(`    ${" ".repeat(u)} ${oe.vertical}${v}${h}${w}${d}`)}}else i.push(`    ${c}${g}${d} ${oe.vertical}     ${p}`)}return i}guessPointerLength(t,n){const r=t.slice(n-1).match(/^[a-zA-Z_][a-zA-Z0-9_]*/);return r?r[0].length:1}}const Is={maxWidth:8192,maxHeight:8192,minWidth:16,minHeight:16,maxFileSizeMB:100};function ep(e,t,n){const i=n??new Se("hdr-loader");return e.ok||(e.status===404?i.error("hdr-not-found",`HDR file not found: ${t}`).suggest(`Check that the file exists at: ${t}`).add():e.status===403?i.error("hdr-permission-denied",`Permission denied loading HDR file: ${t}`).suggest("Check file permissions or CORS settings").add():i.error("hdr-fetch-failed",`Failed to load HDR file '${t}': ${e.status} ${e.statusText}`).add()),i}function tp(e,t,n,i){const r=i??new Se("hdr-loader"),a={...Is,...n};if(e.byteLength===0)return r.error("hdr-empty",`HDR file is empty: ${t}`).add(),r;const s=e.byteLength/(1024*1024);s>a.maxFileSizeMB&&r.error("hdr-too-large",`HDR file too large: ${s.toFixed(1)}MB exceeds limit of ${a.maxFileSizeMB}MB`).suggest("Use a smaller HDR file or increase maxFileSizeMB limit").add();const o=new Uint8Array(e),l=String.fromCharCode(...Array.from(o.slice(0,11)));return!l.startsWith("#?RADIANCE")&&!l.startsWith("#?RGBE")&&r.warning("hdr-invalid-header",`HDR file '${t}' does not have standard Radiance header`).suggest("This may cause parsing errors. Ensure file is in RGBE/HDR format.").add(),r}function np(e,t,n,i,r,a){const s=a??new Se("hdr-loader"),o={...Is,...r};(e<=0||t<=0)&&s.error("hdr-invalid-dimensions",`Invalid HDR dimensions: ${e}x${t}`).add(),(e<o.minWidth||t<o.minHeight)&&s.error("hdr-too-small",`HDR dimensions too small: ${e}x${t} (minimum: ${o.minWidth}x${o.minHeight})`).add(),(e>o.maxWidth||t>o.maxHeight)&&s.error("hdr-too-large-dimensions",`HDR dimensions too large: ${e}x${t} (maximum: ${o.maxWidth}x${o.maxHeight})`).add();const l=d=>d>0&&(d&d-1)===0;(!l(e)||!l(t))&&s.warning("hdr-non-pot",`HDR dimensions ${e}x${t} are not power-of-two`).suggest("This may cause performance issues on some GPUs.").add();const u=e*t*3;n!==u&&s.error("hdr-data-mismatch",`HDR data size mismatch: expected ${u} floats (${e}x${t}x3), got ${n}`).add();const c=e/t;return(c>4||c<.25)&&s.warning("hdr-unusual-aspect",`Unusual HDR aspect ratio: ${c.toFixed(2)}:1`).suggest("Environment maps are typically 2:1 (equirectangular).").add(),s}function ip(e,t,n,i,r){const a=r??new Se("hdr-loader");if(!e)return a.error("texture-create-failed","Failed to create WebGL texture").suggest("GPU may be out of memory or context may be lost").add(),a;const s=i.getError();if(s!==i.NO_ERROR){const l=rp(s,i);a.error("texture-gl-error",`WebGL error during texture creation: ${l} (0x${s.toString(16)})`).add()}const o=i.getParameter(i.MAX_TEXTURE_SIZE);return(t>o||n>o)&&a.error("texture-exceeds-limit",`Texture size ${t}x${n} exceeds GPU limit ${o}x${o}`).suggest(`Use a smaller HDR file (max ${o}px)`).add(),a}function rp(e,t){switch(e){case t.INVALID_ENUM:return"INVALID_ENUM";case t.INVALID_VALUE:return"INVALID_VALUE";case t.INVALID_OPERATION:return"INVALID_OPERATION";case t.OUT_OF_MEMORY:return"OUT_OF_MEMORY";case t.INVALID_FRAMEBUFFER_OPERATION:return"INVALID_FRAMEBUFFER_OPERATION";case t.CONTEXT_LOST_WEBGL:return"CONTEXT_LOST_WEBGL";default:return"UNKNOWN_ERROR"}}class cn extends Error{details;constructor(t,n){super(t),this.details=n,this.name="RenderError",Object.setPrototypeOf(this,cn.prototype)}}class We extends cn{constructor(t,n){super(t,n),this.name="SessionError",Object.setPrototypeOf(this,We.prototype)}}class er extends cn{constructor(t="Production render stopped",n){super(t,n),this.name="RenderStoppedError",Object.setPrototypeOf(this,er.prototype)}}class $t extends cn{constructor(t,n){super(t,n),this.name="EnvironmentLoadError",Object.setPrototypeOf(this,$t.prototype)}}class ap{reporter=new ln;gl;textureRegistry;constructor(t,n){this.gl=t,this.textureRegistry=n}async loadEnvironmentHDR(t,n){console.log(`Loading HDR environment: ${t}`);try{const i=await fetch(t);this.throwIfValidationFails(ep(i,t),`Failed to load HDR from '${t}'.`);const r=await i.arrayBuffer();this.throwIfValidationFails(tp(r,t),`Invalid HDR file '${t}'.`);let a;try{a=Qm.parse(r)}catch(h){const m=h instanceof Error?h.message:String(h);throw console.error(`
❌ HDR parsing failed:
`),console.error(`  • ${m}`),new $t(`Failed to parse HDR file '${t}'. File may be corrupted.`,{path:t,parseError:m})}const{width:s,height:o,data:l}=a;this.throwIfValidationFails(np(s,o,l.length,t),`Invalid HDR data in '${t}'.`);const c=new Kn(this.gl).createRGB32F(l,s,o);this.throwIfValidationFails(ip(c,s,o,this.gl),`Failed to create texture for '${t}'.`),this.textureRegistry.register(n.map,c);const d=$s(this.gl,this.textureRegistry,l,s,o,n);return console.log(`✅ HDR loaded: ${s}×${o} (CDFs built)`),{width:s,height:o,totalWeight:d.totalWeight,data:l}}catch(i){throw i instanceof $t?i:new $t(`Failed to load HDR environment from '${t}'`,{path:t,error:i})}}throwIfValidationFails(t,n){if(t.hasErrors())throw console.error(this.reporter.formatBag(t)),new $t(`${n} See console for details.`);t.hasWarnings()&&console.warn(this.reporter.formatBag(t))}}const ea=64,sp="zq8qS4FJZVTu9vcEeXC6GDfzYtihLJTmwvxkFoYdsuCcDCC8jksJWvDQMLT1EFUT2ZBmTKuLHzIP6JuvmL8mSa3Jetyl9y1YlobC2UEgbQ8yf4tJoOMNzF1z7APuiYFFXuu1uNRZS2N2b4g568G7hEyElmn5XJ1Z+xJsDkQ7d3Kyzv3ViI9TwMq/PPEDELzwyzqMLXNQWfg65YQcfdu6CqiorloDg7vI3vwT9aKWtzwtAVFyU/Q9+YcCIlhni7v2BUceuAyiHcaGw5xsnACXPb5EqR8k90/NkxUAVGh5abc/yqP87c5ReW+R0p07m0Bz/cfiqh00g/r4PVp7YgdF3UUZFWL8Nc1xUf5AAWvk6KmEtDTMERqulJwoQ885dCqYGFQT5Runj7MjxzFKstfr1HYZA6zUKPilyFbAnLToHCqLN+QPYjVuJg3qdH03rBlbR+HWB6Ou+FfGbh/oP2aFl/M08TZpxs6NG0hBNxjtX7NYycbQGAKdmjS6RNJN3/qqqZB3O2tbiNXlVj/G0mEv7INfSvCqc3SDJMW/3OcwhAewPDmITfgYrA6kGCXFbH9YuewgKWm6dHii8dDQBY1VsvKIiR81cLmUvwKyjVjzKMh5PfCg931YWGm7Cftnw8Dd229/KZf0PPTQEUKLUxeeNOVTZwg0rTcMfsV+Ud0e3GFjtYItAlKa/q97kJy02WQjaCicmYpmvsoGGEFxtrXZ2BMkMJj9VQV3aIfhqmCnj5TCdesl7Ht8vajrXWQzcBXT/+4IezC15Ks4JhocbN7ZAbD5ty4Ty6JREUHxnprg/CdcA1jSJ4tqwMAqiV7tO9qACwNLUkmS0LQGvhRiMTnonoG+zaTbIksC7popp+BgZY4XxyYJeLb71UWQNKgcnRJQaTi/qckvf31h+KUInV60drlp847H43/fOyNBkZSf7aXObgP/osNG0EDcUtgWG/mH7kz6N7EuhQZEzuihTH5XI1CydNXOinQZBu82091lQysILG34ox0RDeFe1ZqKKCfhyr1BUH39C1qcrf9Pj42NNEl2gQnR59E8XF1uRIKWs9kLcXZH5ETnWOW02qgD7DXUYImqoqHwjSorGuQ8asObTG0S/thoXDGoQ3lRChTA4DzdTlM+G9pvrArRhVrl/YoGTeaiBkxwzgU/YeDgISv6u1B5F/EqSWeRC0LzvRRQI9S3WfYFQ2ypgyBgL5DJsXdMeg91VtS+pZkTAm70YjCS68INoKRL4yabuT+6/axQHlWG4b6uUUVGgzjMN8uYk1BrZAXEn+WAvKAP8yNmX3e82sQGG+mepWyzLhIoi/sdx6+lNMl8k5c1pBmNIGxif7lAxPIS+NNrQmTc2JV35lGwfwkjD+yBuFzv1bHNhPmJm7+aL3BN76GruSEkXvM2HnaKwLDwlSTL6mcVQpGV3MsghR1HpqKtz89eZeoTiXZx1UyCEjI487ONwO0nClrt5S8Jxr3gJzyn4F/T/O9+kxc4sY5iOfrsEWh8Shspesnblw+Tr4xxav4v9YG3trIXEm4n74lTGkjbLs6uQjruxw4tmVRGU5Xqa7li8TeGDSDX1lC7YwT19S/HCvUhSUueMQv/l1a+AB2HJj3KW/1Nqaz6OifEmJJFKxo4ds90FoUdwgcvbejpkZOAA8zGRbtf5DB5KtNIdZuvsv1WDb6CMnLCk4TUVzQBLA/m7629nr8iM17bep7vq4dVlQzBPc2WZKNqnOU1D4OMbyNRRKkmHNzGf1neWEeqyLkAJuLDYXz0zaAeO9TRCAfo21tYdxn2RtqnhjUx3hFyb7cfgGiREanN/PZ9OyYYwNzFror+fqRLUO1YG2MQdrRvtoDh0ctQa5p54HQueMVZsX8diRIJFr2OwnVb7MjiYz4HsGik+Cn+V0pmO2G13TUDfn+VokT2Z2S4OQ8NilXZVTsmyRTpbUZl/92dwfc6AVaHc4qktCkyTeNn4BzMXXsZId96c0hB+BSzSnEfuf9eik7v1se0LQ0avzht8ISLcQE/qJZa8y1qhEwSGGk6WuqgwqZ8JJcCq/OJWMLRknXyzOleTpg+ptbgI4FUd0WoB2E34ngCJcJ2nD8rvnKaP+E9h46vqCEXF9vXvC2WTKO17eDlyl+hbokqUUhsBPaWjt2yR6jY4pZJIvQQqa/UzxpXEeBC9AIaxqsu2uxrGIeM9uM3oaSnS7IOHABPf2V15Zv8Qj/HGQhI+f6ZxcitBDwHzVbih7qj15b9F2PQMxoLy5Gbp7d3Z3hHCZz73NEwjuuiNF7pAPexujaD6rxNjiG8nUBiMivj0WJE6FGXOY4HDBujtVu34C8LZgNu0LKYlBnkR+aMXRCu+pzv28/PLQyF6zpgV13C/fkGOkJFYrHvDgE4M+979jXRpJ712wcXy1UyNXtfnhONDMPBYtJ3dlfuLYykUvjglHDIsMOcBR/+fHi84WB7Ji/yttMt2H7dYMYcqLZZj3MPJ5J+bGj3OKdhogFL5/YsVDVzrqy+fNk9WkPm6S6ITvEFmmi6QiTPFrJR0BIiUnXXoa6aRN//cYcO+3kkT9DJA6uva90aHyZNmviB8D8pLMbHhez5sZAi7dReMzK8i1lDqvhoFCgJZ07mlqsyBr74KBOlj4Rxn2pl004QgSarRNZBKHC7eSBSGrnJazCAguYe70CctW8oQiU4vqRuhUuFI5pNRy1hX1ADqc9DPJdbaPTOmE6wNyNqDueThBe51NXsWEcomS09udrVRouQEMSDJiYQkn5V9MtnBlusHwYthOHa9qhfsVEVXj+VfMt44pAKaFRDKQrGx8VwGUqQf/s3uQBq84D7wrXBdmznXaFkQ3qKAE9KUmfUGaYxxEkScITaCbajzpIjTmaSe+pVxnZ/2dQecpaP5ufLrbpQHo/emcaIuK0MWON1/mTxv43gTKA90wT2jYOs47fPFdYI/hOz1j0jctvV6rXkxAcYjhqYEsAh7o2Dy28FUTdA9KXNv1SJCPJx67O0fB0f/17EYnDww+3cbw6VP58Zn/fL4nROOIugvReAJ8LzlIHH/dw2IChmtaLl1xwsOeap5G/rXxbWpZ1YKMwtS0Z01wrZjNk6yRMP+ryxn/5yZCKD2cr1PXFSgAF7t9zI4xq4Qp8/rzPTHAbhW1YsSB67Azv8xXohZlma6Q1kizkoCP2jq8AAJE9qMfBMAF9cVjYYm+uRZGT5Nn49tvx/HIuoLWxy1OjuWkHDd6w2rQrnH/qpcWJNLYULQA3jr5yaHX1UjOIDMUw54Duxs7Qm01H4ZCB0x7ztdjUNEGE8bfxtxQmqSm7eCvSPkGG3gzyBEpZQrrEXlFp8QDi0h2UMDeSSoZEgE62lNSzzuIeZfDoa5QzCJ5iepfE58D0NHsTqL31inP4W90ethslKuagCLfV4fM9b+RY0UPHHEpjrN4JG30WPXhG+lXWxe9va9B2CcMvpp5TByghUCMVoiia7nlwyUqeP+zJHA4BWvFnZRdyek5ZfosT54ygyZ89lTkDS2b2ncgdto6R8Ac9dTIiiF2lEKt7BjZmNUkQho9W22J9WMkwo6jIAqbtKP4QbWNNf9e34dCwEB4xB2/Gg+h/uZjFLr1S76vVccGDNIc9BlXVYDLDcSeBlvWKzVy2OkFMtYKx0bSX0EYqXOWBo0HHu7iugkp2zPGYV2Et/dduonqfUzSNaQdEU6K8xxSyWsokNO6h0IVIsSXGd3q4b8uLyexAJQUvSpdISh/G33SBvM7kV+UUmChV5gXfAz+wYlmtDDzL8yPcuWJTp6RfVmeiHgzAF/AMyrHxjBO3h8bHVWyOEGZL3eOXAZazozQKkm0fOwmuYMMC/UAzgyreGeX7IMcc3vnFvVRkG25l+QEgsW+fuzVYDiRwldbv7/43MAthH1Gyi6Q4KqOXBUbY2Ct2Ia0HQpn9CIrxvvwP1sC8GK8U5gmvnbVt4DZbFT/n7F0Y+1haqgvRIuzDLW0LdEJuGZr9ezXmvFpL3bwArJMmAZHPtxTGOV+TWGrGwupCUNk6A9tgPJVu8PidLvnUUdEa3Navm3NFQRlmZyhKnPG1CmMsXiA+Vu3hk31p6ARk8Isgl6SNuancytVBVHp9kW/cRlgSpRqT8Gb+Mg9vj9wiuqiiT7KN2Mn9OE0OEnxUZO5zgtO9aJMLUeDmAwhlSmZIl4AsPXvrciauSCORTVo6393dpHO0jvQeIojtO+74daGfVknxj67jmLtICl4V4rB06OPZO6TmgtrNmTWOW758+r0/Ji4cAPqRT6108qATyXR9bfq3KsoSMisab8rgjC2NqYP7PuY55IL7+fSwJ4YZvsFDMKDkx+fhOONcTVKbZf5iKRfzrjeGtojoe4tTU0Yl17kInA+nZxjZRnnwcK4xpB/C9ZsfUwmU83vurUtBogAW4ykszR1wfjHz9+6SvK1LqQ8ZhFiPDzFwt5TgeaVHgRhuX3LXLjdjyNYahJxJuruW5V5yKBQAkdV2T+u2zH2nFxFQmkNfhKxQM0yrCmv9LFNWmeQzh0e9sKjsdbsyjBvwp3ZraRxRxZ+47HDj30g1aqJ6rVB0alTwqbPTEE6JYY+PuTbSxD2afoIr7tkC401QK/4JFGa1/CRTzPWCVKU0/q7Bei2jCYR+b1FE1dLhGtzwKkQ/nQ5SbbjASrXPyGqmQ5oZ3ZS2aEPdEWdQH1miPsOt0gIim83L5N9OCl5pHq/ytAkQMYaFB0lVbfcwFRTPt4k40wd1UPCj+0pRpUQ0WgKTrAXOLdOh2PIwfWz/7CW1i37gtSCW4nGd3/73lkXoKFENOzW6ynFIBLtze4n6CgMxAEE2Q93O1Mdg562B9vgSM0sENdSjSkBxqae5ZKzCbqgjKXmlRwcQFgSa5Ttjjbw6DIJMV482xOfnxS17O52+JFbFcI+Qv0k/F8b9TLt0BliDnurXJNpdtpAHeBEO7cTBKTrE6uBgRJb7SdxBjx3526ysxUWW9tSHR8fN9DKqsn28ShsGdFD/TbLBAo8ym8TJaYUkz4sLWqaux+liDwRoJaJeZtIHPHN1HU1PBvS6FduZj7QrwraikT40ujy3APFwNwuf00K1moxXkh5PXPkUfIXxG8p0rxc2FQXM2Dd4a27rddY5pl+ou9ZujFP1Ls3/3/L4AfS55DqZYpwMnWdel+ST9nYJyhReBX2DZBj0mdew92m6n881dhBws53kXx9zNHKFankidZPO5FF7phc4WMK7/EeiOcncnlpHfIgk7zoLIXR5ytOmC3ngLJ4i6Q/r2uyFuGYBFhATLkeJWI8o5Nfbp50eLiBMTy6D+MYozQLaUI9EbXCDHA792+fdJdgDVJbeeSyZOCIIEcceYVDKsqPN0BA7i40vFWa7wh1556hevSUj9NDONy3DG2lhwWDw4mOKSLxXcvHXGjelszJsOeUS3NsoaTfRCv6Cupo5lPgm+U1YTIEiHa735Lf2XkY16PVfj/gkB1OKK5DQ3Q5BWpAKo+rxpwzqZO8hMaUlk5v70LqAgSWNJi1LbCgcplbiV1t4DMV2fSpwXzDbwVXeqoyxqfakhAsNaYgKh8vTXpFtugjo+5mfkxZxdanSLs0MempVtYGa+5fsnt1Jg2Kf6lOVTfmu2MZAAr9WkGYMkuvY+I6NcpNARZQEhP7XRCqFgxWGrSIYcaE1A3TaFJovhAVpNsazR4Q2gFHb2/jONzq/si+JNs4XWRac30jquXyUfrsnzDmZuU4MnvanHk259XVLY2BoHGd7nilwYVLSIqBC7/NCheTjov9lf9Bh6VpXIrkJSbWjg6/CPB7UqdE549ZDYQ2K1sOlB1nF8EScNa367tt9Tk0qaD+0QNhHr3MqrGeA28DfvjQqHLNLPFRs+/VsSSbaOZDdi0AVKjiSVbj3X8MC/AXt9jx7n50owhcm48iXuo/NPF9Ge7bb0QRk2cf+VxiwkkWlZaNMJKu8xfMR6CSedw2UEFhBnoelS7XPAe7hDiZipNByUb9ZNBUX1J+wgfJ5DSojDsi6tymlXApcBGCgynL2PNu+uHnA6yqrufsYfECi2nRViudDA3AkRGdpNwx7zKUDKjs4tT5Ot4LDyHRglSKbN04d+WDArp1a3RX3ZeKJ6y7wVOnSlaorDwScuJMTynv7T9Z9xOVftUOcJ1GRPepSqvvGaM26HbxAXJZJr0KspXQnAh2sEq99jVH139b3pIE7CSJVvoETf6hIeXHu3lp3I+NHwT06DAATaKPAv30FfzC7TqPcO8sGytyaf6XVxm8w0M/J68BX8g+bVY35t2UcWcY3A5VoNYDOIPfhy/XlBK4v9Y6WCOm44lP6ZW4MCbruQ+1HjNzNknfmJwAcELsemfmH3/dlliLJDKB4GAetZoUhKWprmsd9s4ECBd36dBhY4xNwYE3W4mrItKgpqXCz2rNkNHDpHUuDitXrKeTGODFt7NcPXmzyo1KG6DwENgueJth88OLXN21tgbvtFMTcp1490dLMUsmGRwc4LZ6S7H3noTA88gK+GO1lZZgXODT/rc6OW1U4lJ3JAQLDKrQBbTaP4BR5NptPXiguj2lQvS+oHrUbNhTfn6VmoDK5dqhVzyZ0ceGxGDdbdXkJ06nU6cCRPFP/EyY+NvA6h4mv/9i2Vg18dDgO5Q+0Ip6lWVWit5UXkgY58tMyL/U7ODqk73ohZoFR2+LOkPfsHlEf/3JpU/esUuyIxK1VHYNb45jWczIlRVXGvEqX9q9qUHx6ohuTlOiw7WoKikhb8Q1Vs+eV7mIoaE2fdyZQs4P1lILoKwYG2VddQksOFtzrj7PqoxmaYmOEmJYBmu7HrE5mxyL2VeCFUIsds0ZQmmy3FSOH5Hwk07uu/iVpX0IvRo7iXsJsbPVDhlT8RU8F0bNXMSvYxILFj1MrdjFH37pUjLyvKbLxCQA5dYjOiyvggSxjejMLD0iLwYAM1A2dhxstBTBWyaYXeGXCRfZNeQqvQpmIpBPYWis19+goHulKGSsIayG9V5EdlGfnQ7JVJo8QlBzab10xSVtD5jN2/qhaNRTMUoGDZ9CGjCA4aald2Es0FMS42gL9/9UzJVTwXauRJkmV4AQHe93QbVO9EMM+w42KCZnyhs6cUQMOzURv9BC4uI+SrZAFt8qnuC3MktoWzLThAmiGoxHuKYRFIG9Z3uvSSlF4T2eTAIKH+pmoCNoCTd+quEtUPvo+EgqTT6CqbJNolrrFuj/rq8UMewhirbr9nmX/lJyrVeD41ZZju74bEnhHdDK20gNUBzyOKM2qxeLfMvAoHbimpKnhw/0dIYa3wf+M6NJNg3vP0iJ69WoZG1hHcc5K1RHGQ6RddNioL3Ye9t9f3QbOKcRDVvEsQgozpByVNlzhoK0mN+PQMgoF/5Mtc12O8MvA4fBlVplPW26R+c5EF+2bBOLcsfTrWzYVqDCDv9nkziNBNBT5za5ll7V0oRnRULkG4pfIbcn3tOlF/WAa/BzE73cqGM+HGTgh06UtC1ey5P2paCbhtkPVIK14rYDl4t6DyUgA0JHxdYvTq46dAOemUtZwfA8jK0Yh8Fm2vvSuSSrQupHdq/ELqH+VVrK4eFfD8zM/Snag9KPypXVUt63+doKFaEjw6zsB4Wvva3NMoxJftaQxCuG3Mmq7cSDQCjpOGy96cF871QAZpVuIYBP3ms0lcSZ+docayKgIMUVGFrbTmwSe14Qo+krrasDP49sWQFg5qmV9L2b8MyZykdmZXlnYEHovvslgRFaGhXLCMqRsiwN6d3gauRscPc3WX/+jBqlIcjtrZ9I1pm11/Gzu6hh81Ulfm5xEAlO5WdU8jJgfRytWdPWIVkyOswFJ4YAUwiWBuCJbjfUWBqjRlHCIBjfPLOWu6+6yUrAMGGnPGdbaeNlhwEdsfVxOTHUxJvXroXigd60PFiF1P4r6Uli77Exc58nEcb+1S46rcXoyne/siPtrOJ0p/We2fzhtEaq0rUYXD7ODPDjg0t+/7RB7a+7mYZfVNgSYvxtn495HdMjQFfXzJHUr0oimD2I4/O7RXFkGiyC2HChURRcIqw3H37/pPp7mfP9dpaD3BsKL+D8CB5DYKef7HCqGMTsJB4TOftHoQ+sXESw0gbbpM1+DvwFxxURcwe9n2KFNgRh6sj4dS8+kzqEDyz52wdvxm+sSnDLMuap93JesNqnerwYqDY9nO1Vm7hil6OUNAFWOR0hNY+24HnaW+HJIYfml1u/7ijE1dMiOqYI55hNMYKEpnpaez0Dx9Ow7AA3Bjjc9RamF3UPE49JteydPkABxrh/zNamT+Ts1L266rf0jecYJcXpXPLgMWHmaIxn7c+Mw+U4xMYxdym21e8YH2M97bcI66I/VSOx3rx+iV8W+zLprdBMil44IhZZNI7uyCoTYXyKXjACp64by/PmBXKSARoIjSsQo/Nmng0R64ejdFUK0mMgtkIs4BqZPwxeUplsFvtDf6C4M3Zcpj3VjrAiwRQtGZIqADrG2H1bXm8hZCT3uPC14n5OjWVoQ9n8Ac4UKvtRLQEKmSlVUWWby6NG4kvAwK8IQwrpp2LPLGoAkFF9+O1DRzjayw3ykwnfUONiCjh1i52OnoKkg1srckgBQE1EB+oWliD1gqlaeHWIc/hkwTQwhWmC2MtkTZDr62hWQ+T83OXXsIbA+KgdIn2nD8TeGAi1Wa8fZdRczzG5hx/0/Zkfih6HyOAbTfRwfF8J2xc/CbTyPWit+LNwGsxHpV/ec74BLVeEMinOy2GJdYcALEsckSkizseZ6lLFOFR/7m0SMrJon66+VMrTCoeT/YIaSOk93sXVe26CZCPGyas8ki/FLxDeZGS57ke0NfAnKTu64bGpbTRwCvyNGZBStKVJ3M7bOmZtf0uigLFTvRr9J3c6z+y/3BHnYK152ZMAZk5/f5uUejIY5Gl+/fwjBuBqnHWzwEx4CNmxMfCLs1bWLDsj9Ufh8WWWpIaTFgH1INL3cdy7BM6UQsorzJbjmBk4y6TGD6CcNvPTIvv1b0zPqcNq91H2pJ7uABvAtuF7OacswMh2doQAOBZX8z4e5yScGeEhhU0Tgdd3tkA7vhVBw5vo+9a1+Aq9LI0AxtXb3z7NoqpzFUbPiD/l1ninflq+QYQUs4eAVvzny94e9cJRSe/mcspeJrWiI3PlfocN4drRZzE60v/lOUNJkU7gS5F7k5dEpQ45Oyg9fpuysL2u1/O6T9z92uooUvu8iH3tb0gxh8q1/hD/dtW5nxs8wbGghI0KaRZt6n6nVQWYgJhtbe9z9iaRnK1pD/YDhXqni9/ZhExUaxC9vF1bHfnF0CwUs8+pDTKdGCien5yqVwlj2mJP9XghIZQXkD8omqLFA6dRx5kWjCOoYME6P9X8CM3w61HfreMJeXi8dHSrofY1DkN4+uBsNOfz199bPGlYlXzGyyisXaRDlPpduqZmZitMnvPyErIealL2vPYQJpU4uYDsI9KRDm+Ep0E/2ePo/MlKhA9Qy0SIYGKlCi728ohu7dMSljqbgTkBDQKSGGEaM6nk6rQoApBbySguk2TlrPNy0jovjwVxYTLp5RgCf0BnNhbvqvqAYSQmXJZU4J9IMtNa/X5CuXEsP8mPRJH6aOx+bgVT4U5sqluCM/J1MsmjRUw4p6820BCR/4n1/J6zOPj6AU3QnUu33ySdQnJi+JCOsAYyTKUnh+1RrmfYQhkvLVzZ50oXmE+FdHq7Ja6TO+l3QQiFvTTJ4gdym4wz1XYGgzHeKTeiVh1LTDBxx9V1nsw4M1+U13e/W/umfo38UeU+59rye5xtIVmQfbE6h23cSIj2xeHo2f9tWQsw98Ose/U6on6i+TuJlMGha1182Lo+HpYWxowkknrzTPSQe02rZcB3vvnxJx0vHIcK/YT2RhftIj10Crst8zVrBmdvOAxnA+FOcJahyaoUyp7F1EeZT14aFpvv46DbIPKluO6C6bTwsHAjv5b/wXQ9DhyUQoHuGNaPJP7Bxnr7kDCnbr2ezVNcEVujX/nNdSOv/SdK6aRT4CHs2wAJlDSTeY0wRZcpPzIHNH6GNmMEPs8/EHZh2rvlDjc7cv5j0eYWNDi+Wkzn/imEQ3DrnwevNdSlp7jQA/CZi8d9hT+WKEZ48ah1YyMpmUetxOREcH+JCdAOjxOBjBaKaIEoLsQgJPIim3qondL8pzVKlh1fm/HAwYsMGTMj4qmwW9+dT+G0ZFX+JXuqTE2MQ7jhq0FYGgeplwuQv232emMKvHnNSEVQgp+1dyjJSpZ0mI4585x2KtrpAZmBPI4Xf7YthppLEtM1zY/OAEirXHXhOLeaCcs4ROQ9s+AXpupyrJSPXXFIf921RoIx8XMtpywm/VW4yf4icgLTsP0HenU7vbOSAIGO9qvc++7ynWsGwhIASxkHeCv8URqC1EhlnT+/0Wukqf0NUmgVf79kFVPGUxirjswYV6WuDiQWpbiFKic5FyqXLSPLqthohmLWTn7E19WakyNiUJpcjYBZFERFE2yTHycYOZJs1JpxbiTX4JFgBsXeFF9sReJy+Mz+pRhwsbtIaIDka0li1wPv6mCFMx2b8gIza3hpf30wwPK8pYxqO0egEHo7JP9DfFbMOEhQsA/OtGqqr6HsnKtvs056F1lQ72poCh3jnrV6pADPx7ZLr6zjs26pxrWg2YKLZa43R1lJTGXb4GAxCS4puvmiTLEDQOcHRL8hPQAtCxz6gFTBiDw/YV8yYwaBEjEdmLs+9RlW/L/uZe1zq5Y3t4kNwOG/qwhEJiz6HEA/Ai7ru8gHLykR7eC0R6bqUnN1bj8myfVffNah0Ryao/5Iv6o9RWUCTSxGp5mePCWlyF8kaVkew4O212C5KOUf3qsJ0wPl+sAkq5loCOchtjQlTngUSXBOZHJ2cpb8SKP01hnRqogF9WL9bdFIO8Se7poM4qGzU8NSDlb+tkR3tGtN4dYu6By6WkLEpop/Ii5So0ZYBTIzff3MrBB13sn0KYzJXXdDEZSrTxJBabgGAhUcCK9QVUvCHd6rEWQFx9syhZMDmR1tIwHYfNufSlULa+nyU8F5tzwLzxJcpgf2LcFD2BuHgKcQbk+PNgN60ZDhoqbb3t4DKquNfRX00lyhSc7HlfGCva29ZSTrcoxGh+7Y0SXC6zzK5Z/trEixIUw4kD1qLO9ucstiQadVOO3EMExWqze6Kl017X8K6JpTy+JWvqegQ7+83bTYr3gbyHFVmbuOTxjLNrM5w+e+lMVXh1P8IG5QOwwFRBC4trzvPisEn8LJyVDXAuaYjPXN72mmo/d6qgSFEOpQdL2mAVhHrt5uUIeDe4QUow2n5K7w6YSOcnLZuvY8WQGks25oyksXTbTZ1IHYFlgyQRm2K9KchCd+P4j0AZYaNvoxLCL+HgFcxBaQQhsZfUNVhyS3blEfa4IzGUUG71kpR1Oq9IYRRiBff+jgV9UdkOE4gwwBdu3MKeCJRak18COBy31z1DnZjIRAAS/WiPl0y2sg2k7av4KPlcp4LFHNaFa6Urnc4BOizDeLo+2+5zpBWm5McHEQ7nv/u2/5lvPMv4YdtkKxiQyo1VCAKEqNaoje4UXKbBrhl1zlfskt5DgihsoTjMePwD0dF/Mgn1/udWBbji1qh8RIYLuwaUIvk4zpXx9zcEiHSmDPWQ2737liU3ej6A7rRKa89opAA7DMDE6N/YrHmd/o8juMRXaCtLLUjzh/IWQVPTWDAqrv+RHa5zvtscVXlccvfXDSQrYIoKGNKB0x0ggjk4Y2bciySg30FO7w2tW35jlGMbIDq8TVNMNJNnikaKJH0kbDCCAG007j2ck6LTSsQl+lzfZ3FrNJP3mzLRAmpS/bIYPYO93Lv+BmVQRRGZwVi0qEUyaY8dVzmi6R1qrFa1bGzL5b+HOlCgeSJbnV7PwIVpVElRHuutrJ8b4BDau3+gXEcMy1usKjWChB8TH0/PP+S45W+WmprI9rWsdNN+yoL77XJPaQ3E5lDqKMisyTV63br/OuFjv3HOTlm8BJ9t+rsOM+DzRXJ6ufzLAZbthKuDydSZtePj9CY1073JWOpUx67bryIbFrmwdE1CtP13ICrEvbAAEhw55dCKdfpkIkKgVQMIvJWEK+glX8vm9KJwELLHkfaJxHbWNdUrE+5PhS7sB88fWX1Jteh2RrK2KNMs6goIZGyIQMfxAGBcMPIlfpvsRdRT2P8ub6jxTrhsozw1z4DoCgpfYCJAIaYLoUFnD+aijSk1fJ8IB2GYqBRJhZM79UXhnixSdcSVkuznyEpGq5GQVRYXFlo00sZX/B7YPgIncHYSCaP/e2SqlwoC31S8gfLon3heMQsO0oP9WN2Xg0FI1lKzTcEfxXzhiSIzpdjYa0+s63NfmBgPhn88ISqTQWZGfAL8n5oBUEar+4tilaza2Q0xGUL58ZgTdBjoyafCoTaa09wzi5DM+Su2mxmMGmtz8IXflQdExWOREfAIfdB3OFwdsvmL2Wa9TxHfMMUjQLXQtYaC8e5qS9YhZ6q0G3yfK/8V6hkxQoetIQUm2DBhfbbSbumjKk0MoDRFYO+1G415qz9dQ9CQKYVGT99w+ZGjXjTM5tKJQGYwpJfl9PBYbQikOYt7sWHz86CTC/RC06t4FzHKtEC4T+/w4t8Xz09c8sfCsxV1Jbk6yV2DLx8NpNy/Z2aWjDGBBv5AN1fWgYhvFR4PSk96ceRBwbcBr0K9CcobXi5dL5Wy+BLGVqCk38HWkDYvv3zsgdpF/5Kw0klZXQb2l27kNT/D1laJtwgBWpvyp2l1bdKGu6rCCnr9l9iz5p5zsYWKUGr1w69r51eeifrQ8C4fvBvxD56AbV85waxPHBUijL67BCFoKqcQmHXOFeMpYja+LchVRwwZf1v4OMMsyYpLcbijLx59W6fbAoUkc9mXY/u74XLmfaKjP/Js0MVXUYAkvLam/uJhWnJMt8H/3qqoInrcUwxkN6OX5OrNinL6vNqFq1UmbCZMG0b3Ro9tAOqZZB0RqVh3FjSPxfsOIcEvdyFPAOfWjMllzLTIDjtZ31DbMfUFXV5O8D45OAsgjCfjDMG/2toEMBc8nLbfZnIvz8PDOUIMkszX2fj1SEp1eeipyFrY4S+EuLrqgBNj20sEnZFx6CipWnrUkNtn9xCMDGvirpYGmTWu2mFoGkH0RilSugkcDznTrI9EHk3w6APKlCXjEEQcps60LQaS7T0okPpRzVjzZ44zeCCiQUsM1q47JITkhuFa77cAnwSC6G+4KbBTcaLL4tQ8U3inope73S8Z+4J8PmM1fRCmTetA9CUchcCbohtpSG7rzMyUIPlbaUYrfnxORwitBJaHV01WIOZopgOWByiyLHBgsowF/zuTZX9CVssaC2o7S/+dxq1MG9PFc2eFvu4LJJ2coEggZv9Yg1Y1P8HQv+dDiHgS77Auks2PVld797sFdXc0KuqJRZ4LbmN42JQ5e+3qYi8SBWnDqdN++8IhFDVKofh4BMdoSxmSzGmqM/XOeFA4yMljPSockvL9CGTYhhhvRLheaqfqvNuSJ0b7mpAksXTjHaW4Z4R6xJjJF+MQd6yr+ZDXumJ+k6bM8zr6re0Q4GW5dqLp7IAmglZHUrUVng3nD6DDOttUqgL77pq1jz6NPh7x/ILbrLc3Ajvn3gBARq6+5yf/FtFz/RiHJgXrpvCfM4jLa5lfBuP+xBinhC203tNlsayayxDYPFS8GX5bnLOGRplrMhGsgYHS2mHtWQG28nbYlz4TYai9tzIjFZruV4XfrxOg90EqwIyDMk8D7wGcq1pDGPewVxsL589w1TOMNt1KkAD1A0gu3S+Eq1NDWw8VPCJnJ+CX0s4dGCt0h74+uR2iQdh79paJzeTRa8Uz6B+AiPYlL09ydonK0eouJVkVaOCuiRYkUlFdzct9MHPNt+OmVn4O0ZG6eaVVT0xw5CG21WXeoEVKOPkhX23GmoZSAjv1VPcpir9H5RmhtN8E8Sblx00/H9wXuKCLK7pVrpMscu/9DQ9D/M5wi1+N29wLaXWxIL9NneLDfM3xDeohzzvdkW5SZZ/AELdgc1XRRPsO/mWotsZYLuzgTna1mbjyD/M2woOmcFjkTXReNIvIyPwAYTj/lBG9E2lmt0SsIXqe1WHewrNdGCcIoXN9W6ZmtzFINpiXFPhwe43up2EYjjNKcEMwCbuWxW0iYjADE7c7ItmEtREQS6dz8MPlGVs9aSCB+tgUJItxwkT6W23HcvUwlKqZUDxga+jAiSoF6VamOdh+0oCbJiFQokXCRf57Dwg/0zOVTqlmXyQz5Hp4KojNSsWG+CktvwiepYHvyj47fLAiXhWR6Ilvg9UB1zVT7ZvBpEMlXxRJ/rKPngbWC0kvJatT4c4ePiw9fvL2XKcYSDRFltCxbRDv99eiCr3V2Ab65nq9mcIA9iGzXqqPIfNn8gvUOdzlnFzEsPz3jMip+XYrcDaczZLULQuR2kwAvbXApXWpNTLSf6GOCsYgFlxQPAnZ4XH4z4lyGBo2Rkfnv6Vhf24aU77W5I4wNbJdg5737lsPuWrkOpa3xw1ZcrAIoE09gvHoMGAWBtN/U5myI29lnSL+C6LQbVyfHQV5RGvae8mGAd0Kj5Xw2vGtr19tcn2dwLrtMFKUoY8K3Qpv88LPAJWRPUg1rvtQfmgQSkCJw140bObfQEhRBhEo1Jz1vMaASYRc5xtFLph4fQZlQFXpl4G7DuJbiM4xeppsROXvkQBX7mQ2TOtj0RC3rJJ5/7WuoNENAf2RYmNJkcjIpuPeCQyybSwDxOfpslHJmRundu4bANbQj0aMrvujGzL87N+tPpFs3hPGjL9L7y7c1N4KO/C6vU0/kMAby/0sNKr5tB9r41G5LDI6R8N+WCIQ7+bfDp1dTxt5rdnFGm1Vd+qEuVUiVH3k6RnAMox2HMsfja1aKiuftIjJ39U9gGisk1MIEimgXLIU2eiSAD7PyKxOVvIa5yf6qmJFXD+yCf2YHasebyfo3dAQX3rhh0xCJiSFejQqwX3tNAWg9LAi2ZeGITk++GWTX9FtF3glLD2EWYdT/bhwJRYoZslG02UZCB6SXKVcs3Yma+mZF0d1rQkxZZKF9HtOSyrFqUCY+XVbZ4yqFesWzWdVf6LCHT4piHBIagK2/P/YjUEyY4TpziS5Ka8CkOFsxjZBZKCsp93O/wzqD/Z+n3EOT7pxZjjbJu6+qnk3c0ni7Y0otmuvaNUGJRyJvrx7NHHc1BQO6n/Mr4+FyFVLnLufLzpsuvDLR9oZ65tbVr7SsEJodfEJTFR2mINWPvnviKGh6gZHzce6SCrc3HI6plXthZ9/UILTvru8k1LlJTkCRof0xqnNgVunLszi3rZhExbsJuIGhtHTVAhEm7Xku3+WOA73qdfO1ImIQrEix1mlBb0R6DJKOZ6ZngX5EGJb3rnZhCOTz04rVoFndlhF6xr7yKWWOpUg+gFUz99ric2DGg/+Ry9anp4//0vHFIqhTaYkmjFfZ8ZzKUYqQd6/BBv884QGEqaUalnzlxO5HWw8442rECnDLBz4zLwyrRG+BUkRcpFin/T/vaoIEeOcPwGx5vUMMUBO9dh0ews318eI+v9CmRpWV2sUAjYhovaQd4awXGR7w5s0B0mK5ywjcct09/lhX06hmC8FLO1wtXv/I9GLgmdmWfEn+sqpb0OAIfUWQW31A5cHuuylLjPEh8kVF0W3r/+JBCPvVF/MLKOmpLkcOPjX1l65gchtjwTrc/U58df2uGCphAjZV/M9jph8dmWzpAsz18ZPxefjP09+jt8UZstMu6bafHCL8NsdUrHS2Fx8Hx0zZGSPfjhalZXGyHtncCv5FOweo2/YOF+1DCWhcrJr6da/QZ/6jAE8tlNu1a0Q7TXyPfG8kV3LTBcMGqoyCZLq5WNDVSJZchE316awp0rSRhfgv4o9sHnHUA8y8dK1mcBWYQSG2K83R9ngb2VfmINJ4sAufHICxD1C84Z2bhWXWXwxB+oK4juRP1NMH7S2DZ0E0SSN/HNWva8a3y5gOPmkUnQiBSJrfq+Q0Tct/HucWVpgpOmwFT5ENS/ljn2qs77KLtl19k0YBtLiWrYxIhSUtampY4xhTJkruuXfHU4L0Hl/wUPR/+opM8aebCDbHt5Ipo9kK72l3HdQsUGyw+R/fcja8DqTEt/KlZMZMSl74ONUCLMPi1dy1aePfCxKNz7V5l3so3ltIpIm9RJ8vS+vQOadYwvakNfBDU9RteLuyyVkKW7hrJaBxBcUXnjUpehpMsGbSU/xGtTfZD7FJLqHrZHU9UUAL6D/oA/IC//iJAIKQpZx3yIowM6WbO0BRYlM5wn0qKMlTCKj4GqBm1lE8EfLgtAS3QR4jjH2pr+WKQ9IZJFfUCjqEHBTmoC2SA2Cemob0df8hSXeaJ+ONgoWonHA";function ta(e,t){const n=atob(sp),i=new Uint8Array(n.length);for(let a=0;a<n.length;a++)i[a]=n.charCodeAt(a);const r=e.createTexture();if(!r)throw new Error("blue-noise: failed to create texture");e.bindTexture(e.TEXTURE_2D,r),e.pixelStorei(e.UNPACK_ALIGNMENT,1),e.texImage2D(e.TEXTURE_2D,0,e.RGB8,ea,ea,0,e.RGB,e.UNSIGNED_BYTE,i),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT),e.bindTexture(e.TEXTURE_2D,null),t.register("blue_noise",r)}class op{gl;resourceManager;renderExecutor;parameterManager;profiler;textureRegistry;hdrLoader;renderers=new Map;activeRendererId=null;sampleCounts=new Map;state="ready";startTime;_time=0;pixelOffset=[0,0];imageSize=[0,0];customParameters=new Map;lostActiveRendererId=null;onContextRestored;resetSalt=0;pinnedResetSalt=null;constructor(t){this.gl=t,this.resourceManager=new Om(t),this.textureRegistry=new Ym(t),ta(t,this.textureRegistry),this.renderExecutor=new qm(t,this.resourceManager,this.textureRegistry),this.parameterManager=new Wm(t),this.hdrLoader=new ap(t,this.textureRegistry),this.startTime=performance.now(),this.profiler=new Km(t),this.renderExecutor.setProfiler(this.profiler),this.renderExecutor.setParameterManager(this.parameterManager),t.canvas.addEventListener("webglcontextlost",n=>{n.preventDefault(),this._handleContextLoss()}),t.canvas.addEventListener("webglcontextrestored",()=>{this._handleContextRestored()})}loadRenderer(t,n){console.log(`Loading renderer '${t}'...`);const i=Es(n);if(i.hasErrors())throw console.error(new ln().formatBag(i)),new Error(`Renderer validation failed for '${t}'. See console for details.`);i.hasWarnings()&&console.warn(new ln().formatBag(i)),this.renderers.has(t)&&(console.log(`Renderer '${t}' already loaded — replacing`),this.unloadRenderer(t));try{this.renderExecutor.loadShaders(n.shaders)}catch(r){throw this.state="error",new Error(`Failed to compile shaders for '${t}': ${r.message}`)}this.resourceManager.loadRenderer(t,n.pipeline),this.renderers.set(t,n),this.sampleCounts.set(t,0),console.log(`Renderer '${t}' loaded successfully`)}unloadRenderer(t){const n=this.renderers.get(t);n&&(this.renderExecutor.unloadShaders(n.shaders.keys()),this.resourceManager.unloadRenderer(t),this.renderers.delete(t),this.sampleCounts.delete(t),this.activeRendererId===t&&(this.activeRendererId=null),console.log(`Renderer '${t}' unloaded`))}validateRenderers(t){for(const n of t)this.renderExecutor.validateShaders(n.shaders)}loadRenderers(t){if(t.length===0)throw new Error("At least one renderer required");for(const n of t)this.loadRenderer(n.id,n);this.selectRenderer(t[0].id),this.state="running"}selectRenderer(t){if(!this.renderers.has(t))throw new Error(`Renderer not loaded: ${t}`);const n=this.renderers.get(t);this.resourceManager.selectRenderer(t),this.renderExecutor.setActivePipeline(n.pipeline);const i=new Map;for(const[r]of n.shaders){const a=this.renderExecutor.getProgram(r);a&&i.set(r,a)}this.parameterManager.initialize(i,n.uniforms),this.activeRendererId=t,this.profiler.reset(),console.log(`Switched to renderer '${t}'`)}renderFrame(){if(this.state==="context-lost")return;if(this.state!=="running")throw new Error(`Cannot render in state: ${this.state}`);if(!this.activeRendererId)throw new Error("No active renderer");const t=this.renderers.get(this.activeRendererId),n=this.sampleCounts.get(this.activeRendererId);this._time=(performance.now()-this.startTime)/1e3;const i=this._buildParameters(n);this.renderExecutor.executePipeline(t.pipeline,i),this.sampleCounts.set(this.activeRendererId,n+1)}renderView(t,n={}){if(this.state!=="running")throw new Error(`Cannot render the view in state: ${this.state}`);if(!this.activeRendererId)throw new Error("No active renderer");const i=this.renderers.get(this.activeRendererId),r=i.ldrRecipe;if(!r)throw new Error("renderView: renderer ships no view recipe (no display pass)");const a=i.pipeline.passes.find(o=>o.id===r.passId);if(!a)throw new Error(`renderView: recipe pass '${r.passId}' not in pipeline`);const s=this.sampleCounts.get(this.activeRendererId);this.renderExecutor.executePass({...a,output:t??r.output,inputs:{textures:{...a.inputs?.textures??{},...r.inputs}}},{...this._buildParameters(s),...n})}_buildParameters(t){const n=this.gl.canvas.width,i=this.gl.canvas.height,r=this.imageSize[0]>0?this.imageSize:[n,i],a={"engine.resolution":[n,i],"engine.imageSize":r,"engine.time":this._time,"engine.sampleCount":t,"engine.resetSalt":this.resetSalt,"engine.pixelOffset":this.pixelOffset};for(const[s,o]of this.customParameters)a[s]=o;return a}setParameter(t,n){this.customParameters.set(t,n)}getParameter(t){return this.customParameters.get(t)}getAllParameters(){const t={};for(const[n,i]of this.customParameters)t[n]=i;return t}enableProfiling(){return this.profiler.enable()}disableProfiling(){this.profiler.disable()}isProfilingEnabled(){return this.profiler.isEnabled()}getPassTiming(t){return this.profiler.getPassTiming(t)}getAllPassTimings(){return this.profiler.getAllTimings()}getState(){return this.state}isReady(){return this.state==="ready"}isRunning(){return this.state==="running"}isError(){return this.state==="error"}getActiveRendererId(){return this.activeRendererId}getAvailableRendererIds(){return Array.from(this.renderers.keys())}get time(){return this._time}getTextureRegistry(){return this.textureRegistry}getActiveRenderer(){return this.activeRendererId&&this.renderers.get(this.activeRendererId)||null}getSampleCount(){return this.activeRendererId&&this.sampleCounts.get(this.activeRendererId)||0}clearAccumulation(){this.activeRendererId&&(this.sampleCounts.set(this.activeRendererId,0),this.resetSalt=this.pinnedResetSalt??this.resetSalt+1,this.resourceManager.clearAllBuffers(),this.parameterManager.clearCache())}getResetSalt(){return this.resetSalt}getPinnedResetSalt(){return this.pinnedResetSalt}pinResetSalt(t){this.pinnedResetSalt=t,t!==null&&(this.resetSalt=t)}resize(t,n){this.resourceManager.resize(t,n);for(const i of this.sampleCounts.keys())this.sampleCounts.set(i,0)}getCanvasSize(){return[this.gl.canvas.width,this.gl.canvas.height]}setPixelOffset(t,n){this.pixelOffset=[t,n]}clearPixelOffset(){this.pixelOffset=[0,0]}setImageSize(t,n){this.imageSize=[t,n]}clearImageSize(){this.imageSize=[0,0]}readExport(t,n){if(!this.activeRendererId)throw new Error("No active renderer");const r=this.renderers.get(this.activeRendererId).exportTargets?.[t];if(!r){const a=this.getExportNames();throw new Error(`Export target '${t}' not defined in renderer '${this.activeRendererId}'. Available: ${a.length>0?a.join(", "):"none"}`)}return this.readBuffer(r.bufferId,r.format,r.attachment||0,n)}readBuffer(t,n,i=0,r){const a=this.gl,[s,o]=this.resourceManager.getBufferSize(t),l=r||{x:0,y:0,width:s,height:o};if(l.x<0||l.y<0||l.width<=0||l.height<=0)throw new Error(`Invalid rectangle: ${JSON.stringify(l)}`);const u=this.resourceManager.getFramebuffer(t);if(a.bindFramebuffer(a.FRAMEBUFFER,u),a.readBuffer(a.COLOR_ATTACHMENT0+i),n==="float"){const c=new Float32Array(l.width*l.height*4);return a.readPixels(l.x,l.y,l.width,l.height,a.RGBA,a.FLOAT,c),c}else{const c=new Uint8Array(l.width*l.height*4);return a.readPixels(l.x,l.y,l.width,l.height,a.RGBA,a.UNSIGNED_BYTE,c),c}}getExportNames(){if(!this.activeRendererId)return[];const t=this.renderers.get(this.activeRendererId);return Object.keys(t.exportTargets||{})}getAvailableBuffers(){return this.activeRendererId?this.renderers.get(this.activeRendererId).pipeline.framebuffers.map(n=>n.id):[]}async loadEnvironmentHDR(t,n){const i=await this.hdrLoader.loadEnvironmentHDR(t,n);return{width:i.width,height:i.height,totalWeight:i.totalWeight,data:i.data}}registerDataTexture(t,n,i,r){const a=new Kn(this.gl);this.textureRegistry.register(t,a.createRGBA32F(n,i,r))}registerDataTextureU32(t,n,i,r){const a=new Kn(this.gl);this.textureRegistry.register(t,a.createRGBA32UI(n,i,r))}registerEnvironmentTable(t,n,i,r){return{totalWeight:$s(this.gl,this.textureRegistry,t,n,i,r.names,{chart:r.chart,compensation:r.compensation}).totalWeight}}dispose(){this.renderExecutor.cleanup(),this.resourceManager.cleanup(),this.textureRegistry.dispose(),this.parameterManager.reset(),this.renderers.clear(),this.sampleCounts.clear(),this.customParameters.clear(),this.activeRendererId=null,this.state="ready"}_handleContextLoss(){console.warn("WebGL context lost — GPU resources invalidated; will rebuild on restore"),this.lostActiveRendererId=this.activeRendererId,this.state="context-lost",this.renderExecutor.invalidate(),this.resourceManager.handleContextLoss(),this.textureRegistry.handleContextLoss(),this.parameterManager.reset(),this.activeRendererId=null}_handleContextRestored(){console.log("WebGL context restored — rebuilding GPU resources");const t=Array.from(this.renderers.values());this.renderers.clear(),this.sampleCounts.clear();try{this.resourceManager.enableRequiredExtensions(),ta(this.gl,this.textureRegistry);for(const i of t)this.loadRenderer(i.id,i);const n=this.lostActiveRendererId&&this.renderers.has(this.lostActiveRendererId)?this.lostActiveRendererId:t[0]?.id;n?(this.selectRenderer(n),this.state="running"):this.state="ready"}catch(n){console.error("Failed to rebuild after context restore:",n),this.state="error"}this.lostActiveRendererId=null,this.state!=="error"&&this.onContextRestored?.()}}const ae={RENDER_STARTED:"render.started",RENDER_STOPPED:"render.stopped",RENDER_COMPLETE:"render.complete",RENDER_PAUSED:"render.paused",RENDER_RESUMED:"render.resumed",RENDER_PROGRESS:"render.progress",RENDER_ERROR:"render.error",ACCUMULATION_RESET:"accumulation.reset",PARAMETER_CHANGED:"parameter.changed",RENDERER_SWITCHED:"renderer.switched",SESSION_SAVED:"session.saved",SESSION_LOADED:"session.loaded",EXTENSION_INSTALLED:"extension.installed",EXTENSION_UNINSTALLED:"extension.uninstalled",CAMERA_MOVED:"camera.moved",TILED_JOB_PROGRESS:"tiledJob.progress",TILED_JOB_COMPLETE:"tiledJob.complete",PRODUCTION_DIALOG_REQUESTED:"production.dialogRequested"};function lp(e){return!(e.startsWith("debug.")||e.startsWith("renderer.")||e.startsWith("engine.")||e.startsWith("env."))}class cp{engine;eventEmitter;mode="interactive";state="stopped";animationId;startTime=0;goal=null;productionResolve;productionReject;accumulationDirty=!1;lastFrameTime=0;fpsHistory=[];lastProgressTime=0;progressIntervalMs=100;onProgress;constructor(t,n){this.engine=t,this.eventEmitter=n}startInteractive(){if(this.mode==="production"&&this.isRunning())throw new Error("Cannot start interactive mode during production render. Stop first with stop().");this.state!=="stopped"&&this.stopInternal(!0),this.mode="interactive",this.state="rendering",this.goal=null,this.startTime=performance.now(),this.lastFrameTime=this.startTime,this.fpsHistory=[],this.consumeDirtyReset(),this.emit(ae.RENDER_STARTED,{mode:"interactive"}),this.runLoop()}startProduction(t){if(this.mode==="production"&&this.isRunning())throw new Error("Production render already in progress. Stop first with stop().");return this.state!=="stopped"&&this.stopInternal(!1),this.mode="production",this.state="rendering",this.goal=t,this.startTime=performance.now(),this.lastFrameTime=this.startTime,this.fpsHistory=[],this.consumeDirtyReset(),console.log(`Started production render: ${t.targetSamples} samples`),this.emit(ae.RENDER_STARTED,{mode:"production",targetSamples:t.targetSamples}),new Promise((n,i)=>{this.productionResolve=n,this.productionReject=i,this.runLoop()})}pause(){this.state==="rendering"&&(this.state="paused",this.animationId!==void 0&&(cancelAnimationFrame(this.animationId),this.animationId=void 0),this.emit(ae.RENDER_PAUSED))}resume(){this.state==="paused"&&(this.state="rendering",this.lastFrameTime=performance.now(),this.consumeDirtyReset(),this.emit(ae.RENDER_RESUMED),this.runLoop())}stop(){this.stopInternal(!0)}resetAccumulation(t="manual"){this.engine.clearAccumulation(),this.startTime=performance.now(),this.accumulationDirty=!1,this.emit(ae.ACCUMULATION_RESET,{reason:t})}requestAccumulationReset(t="manual"){this.isRunning()||this.isPaused()?this.resetAccumulation(t):this.accumulationDirty=!0}consumeDirtyReset(){this.accumulationDirty&&this.resetAccumulation("deferred parameter change")}isRunning(){return this.state==="rendering"}isPaused(){return this.state==="paused"}isAccumulating(){return this.engine.getSampleCount()>1}getMode(){return this.mode}getState(){return this.state}getSampleCount(){return this.engine.getSampleCount()}getElapsedTime(){return performance.now()-this.startTime}getProductionGoal(){if(this.mode==="production"&&this.goal)return{targetSamples:this.goal.targetSamples}}getFPS(){return this.fpsHistory.length===0?0:this.fpsHistory.reduce((t,n)=>t+n,0)/this.fpsHistory.length}stopInternal(t,n){this.state!=="stopped"&&(this.state="stopped",this.animationId!==void 0&&(cancelAnimationFrame(this.animationId),this.animationId=void 0),this.productionReject&&(this.productionReject(n??new er),this.clearProductionPromise()),this.goal=null,t&&(n!==void 0&&this.emit(ae.RENDER_ERROR,{error:n}),this.emit(ae.RENDER_STOPPED)))}runLoop(){const t=()=>{if(this.state==="rendering"){try{this.engine.renderFrame(),this.updateFPS(),this.reportProgress()}catch(n){this.fail(n);return}if(this.mode==="production"&&this.checkGoalMet()){this.complete();return}this.animationId=requestAnimationFrame(t)}};this.animationId=requestAnimationFrame(t)}fail(t){const n=t instanceof Error?t:new Error(String(t));console.error("Rendering stopped: a frame threw.",n),this.stopInternal(!0,n)}updateFPS(){const t=performance.now(),n=t-this.lastFrameTime;this.lastFrameTime=t,n>0&&(this.fpsHistory.push(1e3/n),this.fpsHistory.length>60&&this.fpsHistory.shift())}checkGoalMet(){return this.goal?this.engine.getSampleCount()>=this.goal.targetSamples:!1}complete(){const t=performance.now()-this.startTime,n=this.engine.getSampleCount();console.log(`Production complete: ${n} samples in ${(t/1e3).toFixed(1)}s`),this.state="complete",this.reportProgress(!0),this.goal?.onComplete?.(),this.productionResolve&&(this.productionResolve(),this.clearProductionPromise()),this.goal=null,this.emit(ae.RENDER_COMPLETE,{samples:n,elapsedTime:t})}clearProductionPromise(){this.productionResolve=void 0,this.productionReject=void 0}reportProgress(t=!1){const n=performance.now();if(!t&&n-this.lastProgressTime<this.progressIntervalMs)return;this.lastProgressTime=n;const i=this.buildProgressInfo();this.mode==="production"&&this.goal?.onProgress&&this.goal.onProgress(i),this.onProgress?.(i)}buildProgressInfo(){const t=this.engine.getSampleCount(),n=performance.now()-this.startTime,i={mode:this.mode,state:this.state,timestamp:performance.now(),samples:t,elapsedTime:n,fps:this.getFPS()};return this.mode==="production"&&this.goal&&(i.targetSamples=this.goal.targetSamples,i.percentComplete=t/this.goal.targetSamples*100),i}emit(t,n){this.eventEmitter?.emit(t,n)}}class dp{parameters=new Map;locked=!1;_onChange=null;set onChange(t){this._onChange=t,t&&this.parameters.size>0&&t({changes:Array.from(this.parameters.entries()).map(([n,i])=>({path:n,oldValue:void 0,newValue:i}))})}get onChange(){return this._onChange}lock(){this.locked=!0}unlock(){this.locked=!1}isLocked(){return this.locked}set(t,n){if(this.locked){console.warn(`Ignoring parameter change during production: ${t}`);return}const i=this.parameters.get(t);this.valuesEqual(i,n)||(this.parameters.set(t,n),this._onChange?.({changes:[{path:t,oldValue:i,newValue:n}]}))}batch(t){if(this.locked){console.warn("Ignoring batch parameter update during production");return}const n=[];for(const[i,r]of Object.entries(t)){const a=this.parameters.get(i);this.valuesEqual(a,r)||(this.parameters.set(i,r),n.push({path:i,oldValue:a,newValue:r}))}n.length>0&&this._onChange?.({changes:n})}get(t){return this.parameters.get(t)}resendAll(){!this._onChange||this.parameters.size===0||this._onChange({changes:Array.from(this.parameters.entries()).map(([t,n])=>({path:t,oldValue:n,newValue:n}))})}serialize(){const t={};for(const[n,i]of this.parameters.entries())i instanceof Float32Array||i instanceof Array?t[n]=Array.from(i):i&&typeof i=="object"?t[n]=JSON.parse(JSON.stringify(i)):t[n]=i;return t}restore(t){const n=this._onChange;this._onChange=null;const i=Array.from(this.parameters.entries()).filter(([r])=>!(r in t));this.parameters.clear();for(const[r,a]of Object.entries(t))Array.isArray(a)?this.parameters.set(r,[...a]):this.parameters.set(r,a);this._onChange=n,this._onChange?.({changes:[...Array.from(this.parameters.entries()).map(([r,a])=>({path:r,oldValue:void 0,newValue:a})),...i.map(([r,a])=>({path:r,oldValue:a,newValue:void 0}))]})}valuesEqual(t,n){if(t===n)return!0;if((Array.isArray(t)||ArrayBuffer.isView(t))&&(Array.isArray(n)||ArrayBuffer.isView(n))){const i=t,r=n;if(i.length!==r.length)return!1;for(let a=0;a<i.length;a++)if(i[a]!==r[a])return!1;return!0}return!1}}class up{listeners=new Map;on(t,n){this.listeners.has(t)||this.listeners.set(t,[]),this.listeners.get(t).push(n)}off(t,n){const i=this.listeners.get(t);if(!i)return;const r=i.indexOf(n);r>-1&&i.splice(r,1),i.length===0&&this.listeners.delete(t)}once(t,n){const i=r=>{n(r),this.off(t,i)};this.on(t,i)}emit(t,n){const i=this.listeners.get(t);if(i)for(const r of[...i])try{r(n)}catch(a){console.error(`Error in event handler for '${t}':`,a)}}removeAllListeners(t){t?this.listeners.delete(t):this.listeners.clear()}listenerCount(t){return this.listeners.get(t)?.length||0}eventNames(){return Array.from(this.listeners.keys())}}const hp=/^(ERROR|WARNING):\s*\d+:(\d+):\s*(.+)$/;function mp(e){const t=e.match(hp);return t?{severity:t[1]==="WARNING"?"warning":"error",line:parseInt(t[2],10),message:t[3]}:null}function pp(e,t,n,i){const r=new Se,a=e.split(`
`).filter(s=>s.trim().length>0);for(const s of a){const o=mp(s);if(!o)continue;const l=Od(n,o.line),u=o.severity==="error"?r.error("shader-compile-error",o.message):r.warning("shader-compile-error",o.message);l?u.atLine(t,o.line).withOriginal(l.origin,[`line:${l.localLine}`]):u.atLine(t,o.line),i&&u.withSourceText(i),u.add()}return r}function fp(e,t){const n=e.match(/Shader compilation failed \(([^)]+)\):\s*([\s\S]+)/);if(!n)return null;const i=n[1],r=n[2],a=i.replace(/\s+(fragment|vertex)$/,""),s=t.get(a);if(!s){const o=new Se;return o.error("shader-compile-error",`${i}: ${r}`).add(),o}return pp(r,a,s.blocks,s.assembledSource)}class gp{compiler;engine;parameterStore;eventBus;scene=null;strategies=new Map;renderers=new Map;strategyToRenderer=new Map;activeRendererId=null;sceneData=null;constructor(t){this.compiler=t.compiler,this.engine=t.engine,this.parameterStore=t.parameterStore,this.eventBus=t.eventBus}async initialize(t){const{scene:n,strategies:i,initialParameters:r}=t;if(i.length===0)throw new Error("At least one strategy required");if(this.scene!==null){if(n===this.scene){for(const l of i)this.strategies.set(l.id,l);this.recompile(),this.selectRendererByStrategy(i[0].id),r&&this.parameterStore.batch(r);return}for(const l of this.renderers.keys())this.engine.unloadRenderer(l);this.renderers.clear(),this.strategies.clear(),this.strategyToRenderer.clear(),this.activeRendererId=null}this.scene=n,console.log(`Initializing renderers for scene: ${n.id}`);const a=new ln;console.log(`  Compiling strategies: ${i.map(l=>l.id).join(", ")}`);let s;try{const l=this.compiler.compileScene(n,i);s=l.renderers,this.sceneData=l.sceneData;for(const u of l.warnings)console.warn(`[compiler] ${u}`)}catch(l){throw l instanceof Hn&&console.error(a.formatBag(l.diagnostics)),l}i.forEach((l,u)=>{const c=s[u];this.strategies.set(l.id,l),this.renderers.set(c.id,c),this.strategyToRenderer.set(l.id,c.id)});try{this.engine.loadRenderers(s)}catch(l){throw this.attachShaderDiagnostics(l,s,a),l}const o=s[0];this.engine.selectRenderer(o.id),this.activeRendererId=o.id,r&&this.parameterStore.batch(r),console.log(`Initialized ${s.length} renderers`),console.log(`  Available: ${this.getAvailableRendererIds().join(", ")}`)}async initializeWithPresets(t,n,i={}){const r=n.map(a=>{const s=i[a];if(!s)throw new Error(`Unknown strategy preset: ${a}`);return s.strategy});await this.initialize({scene:t,strategies:r})}recompile(t){const n=t??this.scene;if(!n)throw new Error("Cannot recompile before initialize()");const i=new ln,r=this.activeRendererId,a=[...this.strategies.keys()];let s;try{s=this.compiler.compileScene(n,[...this.strategies.values()]);for(const d of s.warnings)console.warn(`[compiler] ${d}`)}catch(d){throw d instanceof Hn&&console.error(i.formatBag(d.diagnostics)),d}const o=s.renderers.map((d,h)=>({strategyId:a[h],renderer:d})),l=o.map(d=>d.renderer);try{this.engine.validateRenderers(l)}catch(d){throw this.attachShaderDiagnostics(d,l,i),d}this.scene=n,this.sceneData=s.sceneData;const u=new Set(o.map(d=>d.renderer.id));for(const d of[...this.renderers.keys()])u.has(d)||(this.engine.unloadRenderer(d),this.renderers.delete(d));for(const[d,h]of[...this.strategyToRenderer])u.has(h)||this.strategyToRenderer.delete(d);for(const{strategyId:d,renderer:h}of o)this.engine.loadRenderer(h.id,h),this.renderers.set(h.id,h),this.strategyToRenderer.set(d,h.id);const c=r&&this.renderers.has(r)?r:o[0].renderer.id;this.engine.selectRenderer(c),this.activeRendererId=c,this.parameterStore.resendAll(),this.engine.clearAccumulation(),console.log(`Recompiled ${o.length} renderer(s)`),this.eventBus.emit(ae.RENDERER_SWITCHED,{rendererId:c})}selectRenderer(t){if(t!==this.activeRendererId){if(!this.renderers.has(t)){console.warn(`Unknown renderer: ${t}`);return}this.engine.selectRenderer(t),this.activeRendererId=t,this.parameterStore.resendAll(),this.engine.clearAccumulation(),console.log(`Switched to renderer: ${t}`),this.eventBus.emit(ae.RENDERER_SWITCHED,{rendererId:t})}}selectRendererByStrategy(t){const n=this.strategyToRenderer.get(t);if(!n){console.warn(`No renderer for strategy: ${t}`);return}this.selectRenderer(n)}getAvailableRendererIds(){return this.engine.getAvailableRendererIds()}getActiveRendererId(){return this.activeRendererId}getActiveRenderer(){return this.activeRendererId&&this.renderers.get(this.activeRendererId)||null}getSceneData(){return this.sceneData}getCompiledRenderers(){return[...this.renderers.values()]}getScene(){return this.scene}getActiveStrategy(){if(!this.activeRendererId)return null;for(const[t,n]of this.strategyToRenderer)if(n===this.activeRendererId)return this.strategies.get(t)??null;return null}getParameterMetadata(){const t=new Map;if(!this.activeRendererId)return t;const n=this.renderers.get(this.activeRendererId);if(!n?.parameters)return t;for(const[i,r]of Object.entries(n.parameters))t.set(i,r);return t}attachShaderDiagnostics(t,n,i){const r=this.collectSourceMaps(n),a=fp(t?.message??"",r);a&&(console.error(i.formatBag(a)),t.__diagnostics=a)}collectSourceMaps(t){const n=new Map;for(const i of t)if(i.sourceMaps)for(const[r,a]of i.sourceMaps)n.set(r,a);return n}dispose(){this.renderers.clear(),this.strategies.clear(),this.strategyToRenderer.clear(),this.activeRendererId=null,this.scene=null}}const vp=["canvas-container","region-left","region-right","region-toolbar","region-statusbar","region-overlay"];class _p{root;_mode;regions=new Map;constructor(t=document.body,n={}){this.root=t,this._mode=n.mode??"fullscreen",this.createRegions(),this.setMode(this._mode),n.variables&&this.setVariables(n.variables)}createRegions(){for(const t of vp){let n=document.getElementById(t);n||(n=document.createElement("div"),n.id=t,this.root.appendChild(n)),this.regions.set(t,n)}}get mode(){return this._mode}setMode(t){this._mode=t,this.root.dataset.layout=t}getRegion(t){const n=this.regions.get(t);if(!n)throw new Error(`Unknown region: ${t}`);return n}getCanvasContainer(){return this.getRegion("canvas-container")}getOverlay(){return this.getRegion("region-overlay")}showRegion(t){this.getRegion(t).classList.remove("region-hidden")}hideRegion(t){this.getRegion(t).classList.add("region-hidden")}setVariables(t){for(const[n,i]of Object.entries(t)){const r=n.startsWith("--")?n:`--${n}`;this.root.style.setProperty(r,i)}}setVariable(t,n){const i=t.startsWith("--")?t:`--${t}`;this.root.style.setProperty(i,n)}getCanvasSize(){const t=this.getCanvasContainer();return{width:t.clientWidth||window.innerWidth,height:t.clientHeight||window.innerHeight}}dispose(){for(const[t,n]of this.regions)t==="canvas-container"&&n.querySelector("canvas")||n.remove();this.regions.clear(),delete this.root.dataset.layout}}const bp="1.0.0";function Ls(e){return[["picture",e.picture],["scene",e.scene],["strategy",JSON.stringify(e.strategy)],["measurement",JSON.stringify(e.measurement)],["parameters",JSON.stringify(e.parameters)],["spp",String(e.spp)],["resolution",`${e.resolution[0]}x${e.resolution[1]}`],["resetSalt",String(e.resetSalt)],["git",e.git],["date",e.date]].map(([t,n])=>[t,yp(n)])}function yp(e){return e.replace(/[^\x20-\x7e]/g,t=>"\\u"+t.charCodeAt(0).toString(16).padStart(4,"0"))}function Ps(e,t,n){const i=new Uint8Array(t*n*4);for(let r=0;r<t*n;r++){const a=e[r*4+0],s=e[r*4+1],o=e[r*4+2],l=Math.max(a,s,o);if(l<1e-32)i[r*4+0]=0,i[r*4+1]=0,i[r*4+2]=0,i[r*4+3]=0;else{let u=Math.floor(Math.log2(l))+1;const c=Math.pow(2,-u)*256;u=Math.max(-128,Math.min(127,u)),i[r*4+0]=Math.max(0,Math.min(255,Math.floor(a*c))),i[r*4+1]=Math.max(0,Math.min(255,Math.floor(s*c))),i[r*4+2]=Math.max(0,Math.min(255,Math.floor(o*c))),i[r*4+3]=u+128}}return i}function wp(e,t,n){const i=["#?RADIANCE","FORMAT=32-bit_rle_rgbe"];if(n)for(const[r,a]of Ls(n))i.push(`# ${r}=${a}`);return i.push("",`-Y ${t} +X ${e}`,""),new TextEncoder().encode(i.join(`
`))}function na(e,t){const n=URL.createObjectURL(e),i=document.createElement("a");i.href=n,i.download=t,document.body.appendChild(i),i.click(),document.body.removeChild(i),setTimeout(()=>URL.revokeObjectURL(n),6e4)}let xn=null;function xp(e){if(!xn){xn=new Uint32Array(256);for(let n=0;n<256;n++){let i=n;for(let r=0;r<8;r++)i=i&1?3988292384^i>>>1:i>>>1;xn[n]=i>>>0}}let t=4294967295;for(let n=0;n<e.length;n++)t=xn[(t^e[n])&255]^t>>>8;return(t^4294967295)>>>0}function En(e,t){const n=new Uint8Array(12+t.length),i=new DataView(n.buffer);i.setUint32(0,t.length);for(let r=0;r<4;r++)n[4+r]=e.charCodeAt(r);return n.set(t,8),i.setUint32(8+t.length,xp(n.subarray(4,8+t.length))),n}const Ep=new Uint8Array([137,80,78,71,13,10,26,10]);async function Sp(e,t,n,i){const r=new Uint8Array(13),a=new DataView(r.buffer);a.setUint32(0,e),a.setUint32(4,t),r.set([8,2,0,0,0],8);const s=new CompressionStream("deflate"),o=Rp(s.readable),l=s.writable.getWriter(),u=1+3*e,c=Math.max(1,Math.floor((1<<20)/u));let d=new Uint8Array(3*e),h=new Uint8Array(3*e);for(let p=0;p<t;p+=c){const g=Math.min(c,t-p),x=new Uint8Array(g*u);for(let v=0;v<g;v++){const b=n(p+v);for(let y=0;y<e;y++)h[3*y]=b[4*y],h[3*y+1]=b[4*y+1],h[3*y+2]=b[4*y+2];x[v*u]=4,Tp(h,d,x,v*u+1),[d,h]=[h,d]}await l.write(x)}await l.close();const m=[Ep,En("IHDR",r)];if(i)for(const[p,g]of Ls(i))m.push(En("tEXt",new TextEncoder().encode(`pathtracer:${p}\0${g}`)));for(const p of await o)m.push(En("IDAT",p));return m.push(En("IEND",new Uint8Array(0))),new Blob(m,{type:"image/png"})}function Tp(e,t,n,i){for(let r=0;r<e.length;r++){const a=r>=3?e[r-3]:0,s=t[r],o=r>=3?t[r-3]:0,l=a+s-o,u=Math.abs(l-a),c=Math.abs(l-s),d=Math.abs(l-o),h=u<=c&&u<=d?a:c<=d?s:o;n[i+r]=e[r]-h&255}}async function Rp(e){const t=[],n=e.getReader();for(;;){const{done:i,value:r}=await n.read();if(i)return t;t.push(r)}}async function Ms(e,t,n,i,r,a){if(e==="hdr"){const s=[wp(t,n,a)];for(let o=0;o<n;o++)s.push(i(o));na(new Blob(s,{type:"application/octet-stream"}),r)}else na(await Sp(t,n,i,a),r)}function tr(e){return e.map(({picture:t,format:n})=>({picture:t,format:n}))}function Yn(e,t){for(const{picture:n,format:i}of t){const r=e[n];if(r===void 0)throw new Error(`Cannot save '${n}': this renderer keeps ${Object.keys(e).join(", ")||"no pictures"}`);if(!r.includes(i))throw new Error(`Cannot save '${n}' as ${i}: it can be saved as ${r.join(", ")}`)}}class kp{app;coordinator;parameterStore;phase="idle";previousLayoutMode=null;previousResolution=null;profilingWasEnabled=!1;productionLayoutMode="centered";tileView=!1;runId=0;constructor(t,n,i){this.app=t,this.coordinator=n,this.parameterStore=i}async renderProduction(t,n){const i=tr(n?.save??[]);Yn(this.app.getPictureFormats(),i);const r=this.beginProduction(n);try{await this.coordinator.startProduction({targetSamples:t,onProgress:a=>{if(a.samples%100===0){const s=a.percentComplete?.toFixed(1)||"0.0";console.log(`Production: ${a.samples}/${t} (${s}%)`)}}}),i.length>0&&await this.app.saveAll(i),n?.autoSave&&(console.log("Auto-saving session..."),this.app.quickSave())}finally{this.settleProduction(r)}}async extendProduction(t){if(this.phase==="idle")throw new Error("No production render to extend");if(this.phase==="active")throw new Error("A production render is already in progress");const n=this.coordinator.getSampleCount(),i=n+t;console.log(`Extending production: +${t} (${n} → ${i})`);const r=++this.runId;this.parameterStore.lock(),this.phase="active";try{await this.coordinator.startProduction({targetSamples:i})}finally{this.settleProduction(r)}}async renderTiles(t,n,i,r){const a=this.beginProduction();this.previousResolution=this.app.getCanvasSize(),this.app.setImageSize(t[0],t[1]),this.tileView=!0;try{for(const[s,o]of n.entries())this.app.resize(o.width,o.height),this.app.setPixelOffset(o.x,o.y),this.coordinator.resetAccumulation("tile"),await this.coordinator.startProduction({targetSamples:i}),r(o,s)}finally{a===this.runId&&this.exitProduction()}}isIdle(){return this.phase==="idle"}isSettled(){return this.phase==="settled"}exitProduction(){if(this.phase!=="idle"){if(this.settleProduction(),this.tileView&&(this.app.clearPixelOffset(),this.app.clearImageSize(),this.tileView=!1),this.previousLayoutMode&&this.app.hasLayout()&&this.app.getLayoutMode()!==this.previousLayoutMode&&(this.app.setLayoutMode(this.previousLayoutMode),console.log(`Restored layout to '${this.previousLayoutMode}'`)),this.previousResolution){const[t,n]=this.previousResolution;console.log(`Restoring resolution: ${t}x${n}`),this.app.resize(t,n)}this.previousLayoutMode=null,this.previousResolution=null,this.phase="idle"}}beginProduction(t){if(this.phase==="active")throw new Error("A production render is already in progress");this.phase==="settled"&&this.exitProduction(),this.previousLayoutMode=this.app.getLayoutMode(),this.profilingWasEnabled=this.app.isProfilingEnabled();const n=++this.runId;this.parameterStore.lock(),this.phase="active";try{if(this.app.hasLayout()&&this.app.setLayoutMode(this.productionLayoutMode),t?.width&&t?.height){const[i,r]=this.app.getCanvasSize();(t.width!==i||t.height!==r)&&(console.log(`Resizing for production: ${t.width}x${t.height}`),this.previousResolution=[i,r],this.app.resize(t.width,t.height))}this.profilingWasEnabled&&this.app.disableProfiling(),this.coordinator.resetAccumulation("production_start")}catch(i){throw this.exitProduction(),i}return n}settleProduction(t=this.runId){t!==this.runId||this.phase!=="active"||(this.parameterStore.unlock(),this.profilingWasEnabled&&this.app.enableProfiling(),this.phase="settled")}}const ia=64;function Ap(e,t,n){for(const[o,l]of[["width",e],["height",t],["tileSize",n]])if(!Number.isInteger(l)||l<1)throw new Error(`planTiles: ${o} must be a positive integer (got ${l})`);const i=Math.ceil(n/ia)*ia,r=Math.ceil(e/i),a=Math.ceil(t/i),s=[];for(let o=0;o<a;o++){const l=(a-1-o)*i;for(let u=0;u<r;u++){const c=u*i;s.push({col:u,row:o,x:c,y:l,width:Math.min(i,e-c),height:Math.min(i,t-l)})}}return{cols:r,rows:a,size:i,tiles:s}}function $p(e,t,n,i,r){const a=i.width*4;if(r.length!==a*i.height)throw new Error(`placeTile: expected ${a*i.height} bytes for a ${i.width}×${i.height} tile, got ${r.length}`);for(let s=0;s<i.height;s++){const o=n-1-(i.y+s);e.set(r.subarray(s*a,(s+1)*a),(o*t+i.x)*4)}}const Ip=1024;class Lp{app;production;bus;job=null;constructor(t,n,i){this.app=t,this.production=n,this.bus=i}isActive(){return this.job!==null}async render(t){if(this.job)throw new Error("A tiled render is already running");const{width:n,height:i,spp:r}=t,a=tr(t.save);if(!Number.isInteger(r)||r<1)throw new Error(`Tiled render: spp must be a positive integer (got ${r})`);const s=Ap(n,i,t.tileSize??Ip);Yn(this.app.getPictureFormats(),a);const o=a.map(m=>({request:m,pixels:new Uint8Array(n*i*4)})),l=this.app.getPinnedResetSalt();this.app.pinResetSalt(l??this.app.getResetSalt()+1);const u=s.tiles[0],c=this.job={width:n,height:i,spp:r,cols:s.cols,rows:s.rows,completedTiles:0,totalTiles:s.tiles.length,completed:[],current:[u.col,u.row]},d=performance.now();console.log(`Tiled render: ${n}×${i} at ${r} spp, ${s.cols}×${s.rows} tiles of ${s.size}px`);const h=[];try{this.emitProgress(),await this.production.renderTiles([n,i],s.tiles,r,(v,b)=>{for(const{request:w,pixels:E}of o){const $=this.app.capture(w);$p(E,n,i,v,$.format==="hdr"?Ps($.pixels,v.width,v.height):$.pixels)}if(b===s.tiles.length-1)for(const{request:w}of o)h.push(this.app.buildRenderStamp(w.picture,{resolution:[n,i],spp:r}));c.completed.push([v.col,v.row]),c.completedTiles++;const y=s.tiles[b+1];c.current=y?[y.col,y.row]:null,this.emitProgress()});const m=Pp(),p=[];for(const[v,{request:{picture:b,format:y},pixels:w}]of o.entries()){const E=`render_${m}_${b}_${n}x${i}_${r}spp.${y}`,$=n*4;await Ms(y,n,i,P=>w.subarray(P*$,(P+1)*$),E,h[v]),p.push(E)}const g=(performance.now()-d)/1e3;console.log(`Tiled render complete in ${(g/60).toFixed(1)} min: ${p.join(", ")}`);const x={files:p,elapsedSeconds:g};this.bus.emit(ae.TILED_JOB_COMPLETE,x)}finally{this.app.pinResetSalt(l),this.job=null}}emitProgress(){this.job&&this.bus.emit(ae.TILED_JOB_PROGRESS,{...this.job,completed:[...this.job.completed]})}}function Pp(){const e=new Date,t=n=>String(n).padStart(2,"0");return`${e.getFullYear()}${t(e.getMonth()+1)}${t(e.getDate())}_${t(e.getHours())}${t(e.getMinutes())}`}class Mp{root;body;onKeyDown;constructor(t){this.root=document.createElement("div"),this.root.className="error-overlay",Object.assign(this.root.style,{position:"fixed",inset:"0",zIndex:"1100",display:"none",alignItems:"center",justifyContent:"center",fontFamily:"var(--ui-font-family, system-ui, sans-serif)"});const n=document.createElement("div");Object.assign(n.style,{position:"absolute",inset:"0",background:"rgba(0, 0, 0, 0.85)"}),n.addEventListener("click",()=>this.hide()),this.root.appendChild(n);const i=document.createElement("div");Object.assign(i.style,{position:"relative",maxWidth:"720px",maxHeight:"80vh",width:"90%",overflow:"hidden",display:"flex",flexDirection:"column",background:"var(--ui-bg-primary, rgba(30, 30, 30, 0.98))",border:"1px solid var(--ui-border, rgba(255,255,255,0.1))",borderRadius:"var(--ui-radius-xl, 12px)",boxShadow:"var(--ui-shadow-lg, 0 8px 32px rgba(0,0,0,0.5))",color:"var(--ui-text-primary, rgba(255,255,255,0.95))"}),this.root.appendChild(i);const r=document.createElement("div");Object.assign(r.style,{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 20px",borderBottom:"1px solid var(--ui-border, rgba(255,255,255,0.1))"});const a=document.createElement("div");Object.assign(a.style,{display:"flex",alignItems:"center",gap:"10px",fontSize:"var(--ui-font-size-lg, 15px)",fontWeight:"var(--ui-font-weight-bold, 600)"}),a.innerHTML='<span style="color:var(--ui-danger, #f44336);">&#9679;</span> Compilation Error';const s=document.createElement("button");Object.assign(s.style,{background:"none",border:"none",color:"var(--ui-text-secondary, rgba(255,255,255,0.7))",cursor:"pointer",fontSize:"18px",padding:"4px 8px",borderRadius:"var(--ui-radius-sm, 4px)"}),s.textContent="✕",s.addEventListener("click",()=>this.hide()),s.addEventListener("mouseenter",()=>s.style.color="var(--ui-text-primary, #fff)"),s.addEventListener("mouseleave",()=>s.style.color="var(--ui-text-secondary, rgba(255,255,255,0.7))"),r.appendChild(a),r.appendChild(s),i.appendChild(r),this.body=document.createElement("div"),Object.assign(this.body.style,{flex:"1",overflowY:"auto",padding:"16px 20px"}),i.appendChild(this.body);const o=document.createElement("div");Object.assign(o.style,{padding:"12px 20px",borderTop:"1px solid var(--ui-border, rgba(255,255,255,0.1))",display:"flex",justifyContent:"flex-end"});const l=document.createElement("button");Object.assign(l.style,{background:"var(--ui-bg-tertiary, rgba(60,60,60,0.92))",border:"1px solid var(--ui-border, rgba(255,255,255,0.1))",color:"var(--ui-text-primary, rgba(255,255,255,0.95))",padding:"6px 16px",borderRadius:"var(--ui-radius-md, 6px)",cursor:"pointer",fontSize:"var(--ui-font-size-md, 13px)"}),l.textContent="Dismiss",l.addEventListener("click",()=>this.hide()),l.addEventListener("mouseenter",()=>l.style.background="var(--ui-bg-hover, rgba(75,75,75,0.95))"),l.addEventListener("mouseleave",()=>l.style.background="var(--ui-bg-tertiary, rgba(60,60,60,0.92))"),o.appendChild(l),i.appendChild(o),this.onKeyDown=u=>{u.key==="Escape"&&this.hide()},t.appendChild(this.root)}show(t){this.body.innerHTML=this.formatBag(t),this.root.style.display="flex",document.addEventListener("keydown",this.onKeyDown)}hide(){this.root.style.display="none",document.removeEventListener("keydown",this.onKeyDown)}dispose(){this.hide(),this.root.remove()}formatBag(t){const i=t.getSorted().map(r=>this.formatDiagnostic(r));return i.push(this.formatSummary(t)),i.join("")}formatDiagnostic(t){const i=t.severity==="error"?"var(--ui-danger, #f44336)":"var(--ui-warning, #ffc107)",r=t.severity.toUpperCase();let a=`<div style="margin-bottom:16px; padding:12px; background:rgba(255,255,255,0.03); border-radius:var(--ui-radius-md, 6px); border-left:3px solid ${i};">`;if(a+='<div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">',a+=`<span style="background:${i}; color:#fff; font-size:10px; font-weight:600; padding:2px 6px; border-radius:3px; letter-spacing:0.5px;">${r}</span>`,a+=`<span style="font-size:var(--ui-font-size-md, 13px);">${Xt(t.message)}</span>`,a+="</div>",t.location){const s=t.location,o=s.originalLocation;let l;if(o?.path?.length){const d=o.path.find(h=>h.startsWith("line:"));d&&(l=parseInt(d.slice(5),10))}const u=o?.source??s.file??"",c=l??s.line;if(u){let d=u;c&&(d+=`:${c}`),a+=`<div style="font-size:var(--ui-font-size-sm, 12px); color:var(--ui-text-secondary, rgba(255,255,255,0.7)); margin-bottom:8px; font-family:var(--ui-font-mono, monospace);">${Xt(d)}</div>`}if(s.sourceText){const d=l&&s.line?l-s.line:0;a+=this.formatSourceSnippet(s.sourceText,s.line,s.column,d)}}if(t.suggestions?.length)for(const s of t.suggestions)a+=`<div style="font-size:var(--ui-font-size-sm, 11px); color:var(--ui-accent, #4a9eff); margin-top:6px;">${Xt(s.message)}</div>`;return a+="</div>",a}formatSourceSnippet(t,n,i,r=0){const a=t.split(`
`),s=2,o=Math.max(1,n-s),l=Math.min(a.length,n+s),u=l+r,c=String(Math.max(u,1)).length;let d='<pre style="margin:8px 0 0; padding:8px 12px; background:rgba(0,0,0,0.3); border-radius:var(--ui-radius-sm, 4px); font-family:var(--ui-font-mono, monospace); font-size:var(--ui-font-size-sm, 11px); line-height:1.6; overflow-x:auto;">';for(let h=o;h<=l;h++){const m=a[h-1]??"",p=h+r,g=String(p).padStart(c);if(h===n){if(d+='<span style="color:var(--ui-danger, #f44336); font-weight:600;">',d+=`  &gt; ${g} | ${Xt(m)}`,d+=`</span>
`,i&&i>0){const v=" ".repeat(c+5+i-1),y=m.slice(i-1).match(/^[a-zA-Z_][a-zA-Z0-9_]*/),w=y?y[0].length:1;d+=`<span style="color:var(--ui-danger, #f44336);">${v}${"^".repeat(w)}</span>
`}}else d+='<span style="color:var(--ui-text-muted, rgba(255,255,255,0.5));">',d+=`    ${g} | ${Xt(m)}`,d+=`</span>
`}return d+="</pre>",d}formatSummary(t){const n=[],i=t.count("error"),r=t.count("warning");return i>0&&n.push(`<span style="color:var(--ui-danger, #f44336);">${i} error${i!==1?"s":""}</span>`),r>0&&n.push(`<span style="color:var(--ui-warning, #ffc107);">${r} warning${r!==1?"s":""}</span>`),n.length===0?"":`<div style="margin-top:8px; font-size:var(--ui-font-size-md, 13px); color:var(--ui-text-secondary, rgba(255,255,255,0.7));">${n.join(", ")}</div>`}}function Xt(e){return e.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}class nr{builtinAssets=new Zs;compiler;engine;coordinator;parameterStore;eventBus;rendererManager;gl;extensions=new Map;layout=null;production;restoring=!1;tiled;errorOverlay;imageParameters=null;displayedPicture=null;config=null;constructor(t){t.width=t.clientWidth||window.innerWidth,t.height=t.clientHeight||window.innerHeight;const n=t.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,stencil:!1,preserveDrawingBuffer:!1,powerPreference:"high-performance"});if(!n)throw new Error("WebGL2 not supported");this.gl=n,this.compiler=new Am,this.engine=new op(n),this.eventBus=new up,this.parameterStore=new dp,this.coordinator=new cp(this.engine,this.eventBus),this.eventBus.on(ae.ACCUMULATION_RESET,()=>{this.imageParameters=this.parameterStore.serialize()}),this.eventBus.on(ae.RENDER_ERROR,i=>this._showErrorOverlay(i.error)),this.eventBus.on(ae.RENDERER_SWITCHED,()=>this._applyDisplayedPicture()),this.engine.onContextRestored=()=>{this._restoreAfterContextLoss()},this.rendererManager=new gp({compiler:this.compiler,engine:this.engine,parameterStore:this.parameterStore,eventBus:this.eventBus}),this.parameterStore.onChange=i=>{let r=null;for(const a of i.changes){this.engine.setParameter(a.path,a.newValue);const s=a.oldValue===a.newValue;!s&&this._triggersReset(a.path)&&(r=`parameter: ${a.path}`),s||this.eventBus.emit(ae.PARAMETER_CHANGED,{path:a.path,oldValue:a.oldValue,newValue:a.newValue})}r!==null&&this.coordinator.requestAccumulationReset(r)},this.coordinator.onProgress=i=>{this.eventBus.emit(ae.RENDER_PROGRESS,i)},this.production=new kp(this,this.coordinator,this.parameterStore),this.tiled=new Lp(this,this.production,this.eventBus),this.errorOverlay=new Mp(document.body),console.log("App created")}static create(t=document.body,n={}){const i=n.layout??"fullscreen",r=new _p(t,{mode:i,variables:n.layoutVariables}),a=document.createElement("canvas");r.getCanvasContainer().appendChild(a);const s=new nr(a);return s.setLayout(r),s}async initialize(t){if(t.scene?.environment?.type==="procedural")try{this._bakeProceduralEnvironment(t.scene,bi(t.strategies))}catch(n){throw this._showErrorOverlay(n),n}try{await this.rendererManager.initialize(t),await this.builtinAssets.upload(this.rendererManager.getCompiledRenderers(),this.engine)}catch(n){throw this._showErrorOverlay(n),n}if(t.scene!==void 0)try{await this._uploadSceneGeometry(this.rendererManager.getSceneData())}catch(n){throw this._showErrorOverlay(n),n}this.config=t,await this._loadImageEnvironment(t),this.imageParameters=this.parameterStore.serialize()}async _loadImageEnvironment(t){const n=t.scene?.environment,i=t.environmentHDR??(n?.type==="image"?n.url:void 0);if(i)try{const r=await this.engine.loadEnvironmentHDR(i,ut);this.engine.setParameter("env.size",[r.width,r.height]),this.engine.setParameter("env.totalWeight",r.totalWeight);let a=null;const s=Oi[1];for(const{chart:o,compensation:l}of bi(t.strategies)){const u=Xn(o,l);if(u==="")continue;let c=r.data,d=r.width,h=r.height;o==="octahedral"&&(a??=Lm(r.data,r.width,r.height,s),c=a,d=s,h=s,this.engine.setParameter("env.sizeOct",[s,s])),this.engine.registerEnvironmentTable(c,d,h,{names:{map:ut.map,cond:`${ut.cond}${u}`,marg:`${ut.marg}${u}`},chart:o,compensation:l})}}catch(r){throw console.error(`Failed to load HDR environment: ${i}`,r),r}}async _restoreAfterContextLoss(){const t=this.config;if(t===null)return;const n=this.coordinator.isRunning();n&&this.coordinator.pause(),this.restoring=!0;try{const i=this.engine.getActiveRendererId();t.scene?.environment?.type==="procedural"&&(this._bakeProceduralEnvironment(t.scene,bi(t.strategies)),i!==null&&this.engine.selectRenderer(i));const r=this.rendererManager.getSceneData();r!==null&&await this._uploadSceneGeometry(r),await this.builtinAssets.upload(this.rendererManager.getCompiledRenderers(),this.engine),await this._loadImageEnvironment(t),this.parameterStore.resendAll(),this.coordinator.resetAccumulation("WebGL context restored"),console.log("Scene data, environment and parameters restored after WebGL context loss")}catch(i){console.error("Restoring after WebGL context loss failed:",i),this._showErrorOverlay(i,"context-lost");return}finally{this.restoring=!1}this.production.isSettled()?this.start():n&&this.coordinator.isPaused()&&this.coordinator.resume()}async _uploadSceneGeometry(t){const n=await Nm(t);if(n!==null){for(const[i,r]of Object.entries(n.channels))this.engine.registerDataTexture(pu(i),r.data,r.width,r.height);n.nodesq!==null&&this.engine.registerDataTextureU32(us,n.nodesq.data,n.nodesq.width,n.nodesq.height)}}_bakeProceduralEnvironment(t,n){const i=t.environment,r=[...new Set(n.map(a=>a.chart))];for(const a of r){const s=$m(t,a);if(!s)return;const[o,l]=Ts(i,a);this.engine.loadRenderers([s]);try{this.engine.renderFrame();const u=this.engine.readExport("table"),c=new Float32Array(o*l*3);for(let d=0;d<o*l;d++)c[3*d]=u[4*d],c[3*d+1]=u[4*d+1],c[3*d+2]=u[4*d+2];for(const d of n.filter(h=>h.chart===a)){const h=Xn(d.chart,d.compensation),{totalWeight:m}=this.engine.registerEnvironmentTable(c,o,l,{names:{map:ut.map,cond:`${ut.cond}${h}`,marg:`${ut.marg}${h}`},chart:d.chart,compensation:d.compensation});console.log(`Baked procedural environment [${d.chart}${d.compensation?"+comp":""}]: ${o}×${l}, totalWeight ${m.toFixed(3)}`)}this.engine.setParameter(a==="octahedral"?"env.sizeOct":"env.size",[o,l])}finally{this.engine.unloadRenderer(s.id)}}}async initializeWithPresets(t,n,i={}){await this.rendererManager.initializeWithPresets(t,n,i),await this.builtinAssets.upload(this.rendererManager.getCompiledRenderers(),this.engine)}async recompile(t){const n=this.coordinator.isRunning();n&&this.coordinator.pause();try{this.rendererManager.recompile(t)}catch(i){throw this._showErrorOverlay(i),n&&this.coordinator.resume(),i}try{await this.builtinAssets.upload(this.rendererManager.getCompiledRenderers(),this.engine),await this._uploadSceneGeometry(this.rendererManager.getSceneData())}catch(i){throw this._showErrorOverlay(i),i}this.imageParameters=this.parameterStore.serialize(),n&&this.coordinator.resume()}_triggersReset(t){const n=this.rendererManager.getParameterMetadata().get(t);return n?.triggersReset!==void 0?n.triggersReset:lp(t)}_showErrorOverlay(t,n="invalid-state"){let i;t instanceof Hn?i=t.diagnostics:t?.__diagnostics&&(i=t.__diagnostics),i===void 0&&(i=new Se("runtime"),i.error(n,t instanceof Error?t.message:String(t)).add()),this.errorOverlay.show(i)}async loadEnvironmentHDR(t){if(this.config===null)throw new Error("loadEnvironmentHDR: call initialize() first");const n={...this.config,environmentHDR:t};await this._loadImageEnvironment(n),this.config=n,this.clearAccumulation()}getAvailableRendererIds(){return this.rendererManager.getAvailableRendererIds()}getActiveRendererId(){return this.rendererManager.getActiveRendererId()}getActiveRenderer(){return this.rendererManager.getActiveRenderer()}selectRenderer(t){this.rendererManager.selectRenderer(t)}selectRendererByStrategy(t){this.rendererManager.selectRendererByStrategy(t)}start(){this.refuseWhileRestoring("start")||(this.production.exitProduction(),this.coordinator.startInteractive())}stop(){this.coordinator.stop(),this.production.exitProduction()}pause(){this.coordinator.pause()}resume(){this.refuseWhileRestoring("resume")||this.coordinator.resume()}refuseWhileRestoring(t){return this.restoring?(console.warn(`${t} ignored: the WebGL context is being restored`),!0):!1}isActive(){return this.coordinator.isRunning()}isPaused(){return this.coordinator.isPaused()}isLocked(){return this.parameterStore.isLocked()}async renderProduction(t,n){if(this.refuseWhileRestoring("renderProduction"))throw new Error("The WebGL context is being restored; try again when it is back");return this.production.renderProduction(t,n)}async extendProduction(t){if(this.refuseWhileRestoring("extendProduction"))throw new Error("The WebGL context is being restored; try again when it is back");return this.production.extendProduction(t)}async renderTiled(t){if(this.refuseWhileRestoring("renderTiled"))throw new Error("The WebGL context is being restored; try again when it is back");if(this.tiled.isActive())throw new Error("A tiled render is already running");this.stop();try{await this.tiled.render(t)}finally{this.production.isIdle()&&this.start()}}isTiledRenderActive(){return this.tiled.isActive()}renderFrame(){this.engine.renderFrame()}clearAccumulation(){this.coordinator.resetAccumulation("manual")}getSampleCount(){return this.coordinator.getSampleCount()}getElapsedTime(){return this.coordinator.getElapsedTime()}getFPS(){return this.coordinator.getFPS()}getRenderMode(){return this.coordinator.getMode()}getRenderState(){return this.coordinator.getState()}getStats(){const t=this.engine.isProfilingEnabled(),n=t?this.engine.getAllPassTimings():null;let i=null;if(n){i={};for(const[r,a]of n)i[r]=a}return{samples:this.getSampleCount(),fps:this.getFPS(),elapsedMs:this.getElapsedTime(),resolution:this.getCanvasSize(),mode:this.getRenderMode(),state:this.getRenderState(),rendererId:this.rendererManager.getActiveRendererId(),profilingEnabled:t,gpuTimings:i}}enableProfiling(){return this.engine.enableProfiling()}disableProfiling(){this.engine.disableProfiling()}isProfilingEnabled(){return this.engine.isProfilingEnabled()}setParameter(t,n){this.parameterStore.set(t,n)}setParameters(t){this.parameterStore.batch(t)}getParameter(t){const n=this.parameterStore.get(t);return n!==void 0?n:this.rendererManager.getParameterMetadata().get(t)?.default}getAllParameters(){return this.parameterStore.serialize()}getParameterMetadata(){return this.rendererManager.getParameterMetadata()}saveSession(){try{const t=this._buildSessionState();return this.eventBus.emit(ae.SESSION_SAVED,t),t}catch(t){throw new We("Failed to save session",{error:t})}}restoreSession(t){try{if(!t||typeof t!="object")throw new We("Invalid session data: expected object",{session:t});if(t.parameters){const n={...t.parameters};for(const i of Dp)delete n[i];this.parameterStore.restore(n)}if(t.rendererId&&this.rendererManager.selectRenderer(t.rendererId),t.extensions)for(const[n,i]of Object.entries(t.extensions)){const r=this.extensions.get(n);r?.restoreState&&r.restoreState(i)}return console.log("Session restored"),this.eventBus.emit(ae.SESSION_LOADED,t),t}catch(n){throw n instanceof We?n:new We("Failed to restore session",{error:n})}}quickSave(){try{const t=this.saveSession(),n=this._generateSessionFilename(),i=JSON.stringify(t,null,2),r=new Blob([i],{type:"application/json"}),a=URL.createObjectURL(r),s=document.createElement("a");s.href=a,s.download=n,s.click(),URL.revokeObjectURL(a),console.log(`Session saved: ${n}`)}catch(t){throw new We("Failed to quick save session",{error:t})}}loadSessionFromFile(){const t=document.createElement("input");t.type="file",t.accept=".json",t.onchange=async()=>{const n=t.files?.[0];if(n)try{const i=await n.text(),r=JSON.parse(i);this.restoreSession(r),console.log(`Session loaded from: ${n.name}`)}catch(i){throw i instanceof We?i:new We("Failed to load session from file",{filename:n.name,error:i})}},t.click()}_buildSessionState(){const t={};for(const[r,a]of this.extensions)a.saveState&&(t[r]=a.saveState());const n={version:bp,timestamp:Date.now(),parameters:this.parameterStore.serialize(),rendererId:this.rendererManager.getActiveRendererId(),extensions:t},i=this.coordinator.getProductionGoal();return i&&(n.productionGoal=i),n}_generateSessionFilename(){const t=new Date,n=t.getFullYear(),i=String(t.getMonth()+1).padStart(2,"0"),r=String(t.getDate()).padStart(2,"0"),a=String(t.getHours()).padStart(2,"0"),s=String(t.getMinutes()).padStart(2,"0"),o=String(t.getSeconds()).padStart(2,"0");return`session_${n}${i}${r}_${a}${s}${o}.json`}resize(t,n){const i=this.gl.canvas;i.width=t,i.height=n,this.engine.resize(t,n),this.engine.clearAccumulation(),console.log(`Resized to ${t}×${n}`)}resizeToWindow(){this.resize(window.innerWidth,window.innerHeight)}setPixelOffset(t,n){this.engine.setPixelOffset(t,n)}clearPixelOffset(){this.engine.clearPixelOffset()}setImageSize(t,n){this.engine.setImageSize(t,n)}clearImageSize(){this.engine.clearImageSize()}getAvailableExports(){return this.engine.getExportNames()}getPictureFormats(){return Object.fromEntries(Object.entries(this.engine.getActiveRenderer()?.exportTargets??{}).filter(([,t])=>t.picture!==void 0).map(([t,n])=>[t,n.picture.formats]))}getPictures(){return Object.keys(this.getPictureFormats())}getDisplayedPicture(){const t=this.getPictures();return this.displayedPicture!==null&&t.includes(this.displayedPicture)?this.displayedPicture:t[0]}showPicture(t){const n=this.getPictures();if(!n.includes(t))throw new Error(`No picture '${t}' (this renderer keeps: ${n.join(", ")})`);this.displayedPicture=t,this._applyDisplayedPicture(),this.engine.isRunning()&&this.engine.renderView("screen")}_applyDisplayedPicture(){this.engine.setParameter("renderer.picture",Math.max(0,this.getPictures().indexOf(this.getDisplayedPicture())))}readExport(t){return this.engine.readExport(t)}getCanvasSize(){return this.engine.getCanvasSize()}getCanvas(){return this.gl.canvas}capture(t){return Yn(this.getPictureFormats(),[t]),t.format==="hdr"?{format:"hdr",pixels:this.readExport(t.picture)}:(this.engine.renderView("ldr",{"renderer.picture":this.getPictures().indexOf(t.picture)}),{format:"png",pixels:this.readExport("ldr")})}async save(t,n,i){await this.saveAll([{picture:t,format:n}],i)}async saveAll(t,n){const i=tr(t);Yn(this.getPictureFormats(),i);const[r,a]=this.getCanvasSize(),s=i.map(o=>({request:o,image:this.capture(o),stamp:this.buildRenderStamp(o.picture),name:i.length===1&&n||this._generateExportFilename(o.picture,o.format)}));for(const{request:o,image:l,stamp:u,name:c}of s){const d=l.format==="hdr"?Ps(l.pixels,r,a):l.pixels,h=r*4;await Ms(l.format,r,a,m=>d.subarray((a-1-m)*h,(a-m)*h),c,u),console.log(`Saved ${o.picture} (${o.format}): ${c}`)}}buildRenderStamp(t,n){const[i,r]=n?.resolution??this.getCanvasSize(),a=this.rendererManager.getScene(),s=this.rendererManager.getActiveStrategy();return{picture:t,scene:a==null?"unknown":a.provenance!==void 0?`${a.id} [${a.provenance}]`:a.id,strategy:s==null?null:{...s,estimator:{...s.estimator,wavelengths:oa(rt[s.measurement.color??"rgb"],s.estimator.wavelengths)}},measurement:a!=null&&s!=null?ns(a,s):null,parameters:this.imageParameters??this.parameterStore.serialize(),spp:n?.spp??this.coordinator.getSampleCount(),resolution:[i,r],resetSalt:this.engine.getResetSalt(),git:"gallery",date:new Date().toISOString()}}pinResetSalt(t){this.engine.pinResetSalt(t)}getPinnedResetSalt(){return this.engine.getPinnedResetSalt()}getResetSalt(){return this.engine.getResetSalt()}getActiveStrategy(){return this.rendererManager.getActiveStrategy()}_generateExportFilename(t,n){const i=new Date,r=i.getFullYear(),a=String(i.getMonth()+1).padStart(2,"0"),s=String(i.getDate()).padStart(2,"0"),o=String(i.getHours()).padStart(2,"0"),l=String(i.getMinutes()).padStart(2,"0"),u=this.coordinator.getSampleCount();return`${t}_${r}${a}${s}_${o}${l}_${u}spp.${n}`}use(t){if(this.extensions.has(t.name)){console.warn(`Extension '${t.name}' already installed`);return}if(t.dependencies){for(const n of t.dependencies)if(!this.extensions.has(n))throw new Error(`Extension '${t.name}' requires '${n}'`)}t.install(this,this.eventBus),this.extensions.set(t.name,t),console.log(`Extension installed: ${t.name}${t.version?` v${t.version}`:""}`),this.eventBus.emit(ae.EXTENSION_INSTALLED,{name:t.name,version:t.version})}unuse(t){const n=this.extensions.get(t);if(!n){console.warn(`Extension '${t}' not installed`);return}n.uninstall?.(),this.extensions.delete(t),this.eventBus.emit(ae.EXTENSION_UNINSTALLED,{name:t})}getExtensionNames(){return Array.from(this.extensions.keys())}getExtension(t){return this.extensions.get(t)}getEventBus(){return this.eventBus}setLayout(t){this.layout=t}getLayout(){return this.layout}hasLayout(){return this.layout!==null}getLayoutMode(){return this.layout?.mode??null}setLayoutMode(t){if(!this.layout)throw new Error("No layout configured. Call setLayout() first.");this.layout.setMode(t)}getRegion(t){if(!this.layout)throw new Error("No layout configured. Call setLayout() first.");return this.layout.getRegion(t)}getCanvasContainer(){if(!this.layout)throw new Error("No layout configured. Call setLayout() first.");return this.layout.getCanvasContainer()}dispose(){this.stop();for(const[,t]of this.extensions)t.uninstall?.();this.extensions.clear(),this.eventBus.removeAllListeners(),this.errorOverlay.dispose(),this.layout?.dispose(),this.layout=null,this.engine.dispose(),this.rendererManager.dispose()}}function bi(e){const t=new Map;for(const n of e??[]){const i=n.estimator.envSampler??"equirect",r=n.estimator.envCompensation??!1;t.set(`${i}|${r}`,{chart:i,compensation:r})}return t.size===0&&t.set("equirect|false",{chart:"equirect",compensation:!1}),[...t.values()]}const Dp=["env.size","env.sizeOct","env.totalWeight"];function Cp(e,t,n){return{...e,measurement:{...e.measurement,camera:{...e.measurement.camera,position:t,target:n}}}}const Np=()=>new URLSearchParams(location.search).get("look")==="dark"?"dark":"paper",Op={paper:{bg:"#f7f5f0",ink:"#2c2c2c",secondary:"#6b6b6b",accent:"#3d5a80",border:"#ddd9d2",card:"rgba(247,245,240,0.8)",onAccent:"#fff"},dark:{bg:"#1e1d1b",ink:"#d5d3cf",secondary:"#9a9894",accent:"#7a9abb",border:"#383735",card:"rgba(30,29,27,0.72)",onAccent:"#1e1d1b"}},Ds=e=>Op[e];function Fp(e){const t=Ds(e),n=document.createElement("link");n.rel="stylesheet",n.href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;1,400&family=IBM+Plex+Sans:wght@400;500&display=swap",document.head.appendChild(n);const i=document.createElement("style");i.textContent=`
    body { margin: 0; overflow: hidden; background: ${t.bg}; }
    .g-title { position: fixed; left: 28px; top: 24px; color: ${t.ink}; pointer-events: none; }
    .g-title h1 { margin: 0; font: 500 22px/1.2 'EB Garamond', Georgia, serif; letter-spacing: 0.01em; }
    .g-title p { margin: 4px 0 0; font: italic 16px/1.35 'EB Garamond', Georgia, serif; color: ${t.secondary}; max-width: 32ch; }
    .g-card { background: ${t.card}; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border: 1px solid ${t.border}; }
    .g-bar { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
      display: flex; align-items: center; gap: 14px; padding: 8px 14px; border-radius: 999px;
      font: 400 13px/1 'IBM Plex Sans', 'Helvetica Neue', sans-serif; color: ${t.ink}; }
    .g-chip { border: 0; background: none; font: inherit; color: ${t.secondary}; padding: 6px 10px; border-radius: 999px; cursor: pointer; }
    .g-chip.on { color: ${t.onAccent}; background: ${t.accent}; }
    .g-sep { width: 1px; height: 18px; background: ${t.border}; }
    .g-play { width: 28px; height: 28px; border-radius: 50%; border: 1px solid ${t.border}; background: none; color: ${t.ink}; cursor: pointer; font-size: 11px; }
    .g-range { -webkit-appearance: none; appearance: none; width: 160px; height: 2px; background: ${t.border}; outline: none; }
    .g-range::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; border-radius: 50%; background: ${t.accent}; cursor: pointer; }
    .g-label { color: ${t.secondary}; font-size: 12px; }
    .g-readout { font: italic 17px/1.3 'EB Garamond', Georgia, serif; color: ${t.ink}; }
    @media (max-width: 640px) {
      .g-bar { flex-wrap: wrap; justify-content: center; border-radius: 16px; width: calc(100% - 32px); box-sizing: border-box; bottom: 16px; }
      .g-title { left: 16px; top: 16px; } }
  `,document.head.appendChild(i)}function Bp(){const e=document.createElement("div");return e.className="g-bar g-card",document.body.appendChild(e),e}const vt=[0,1.2,0],Cs=1.15,qp=.8,yi=e=>e.toFixed(4),xt=`(p - vec3(${yi(vt[0])}, ${yi(vt[1])}, ${yi(vt[2])}))`,zp=`pow(1.0 + u_bh_mass / max(length(${xt}), 0.0001), 2.0)`,jp=`(${xt}.y * cos(u_disk_tilt) - ${xt}.z * sin(u_disk_tilt))`,Gp=`(${xt}.y * sin(u_disk_tilt) + ${xt}.z * cos(u_disk_tilt))`,Ns=`length(vec2(${xt}.x, ${Gp}))`,Up=`exp(-pow((${Ns} - ${qp.toFixed(2)}) / 0.13, 2.0)) * exp(-pow(${jp} / 0.04, 2.0))`,Hp=`clamp((${Ns} - 0.66) / 0.3, 0.0, 1.0)`,Wp=`mix(vec3(1.0, 0.78, 0.45), vec3(0.95, 0.28, 0.05), ${Hp})`,Vp=`u_disk_glow * ${Up} * ${Wp}`,An={param:"bh.mass",default:.15,min:0,max:.26},$n={param:"disk.tilt",default:.3,min:-.2,max:1.4},In={id:"accretion-ball",name:"Accretion ring in a crystal ball",ambientSpace:{type:"euclidean"},objects:[{type:"plane",parameters:{normal:[0,1,0],offset:0},material:"floor",name:"floor"},{type:"sphere",parameters:{center:vt,radius:Cs},material:"ball",name:"ball"}],materials:{floor:{model:"lambert",albedo:[.69,.665,.62]},ball:{model:"dielectric",medium:{ior:{kind:"glsl",source:zp,params:[An]},emission:{kind:"glsl",source:Vp,params:[$n,{param:"disk.glow",default:60,min:0,max:200}]},sigma_a:{kind:"glsl",source:`vec3(13.0, 13.5, 14.5) * smoothstep(0.96, 1.06, length(${xt}))`}}}},lights:[],environment:{type:"procedural",glsl:{kind:"glsl",source:"vec3(1.0, 0.962, 0.895) * mix(1.0, 0.07, smoothstep(0.5, 0.7, abs(dir.x)) * smoothstep(0.42, 0.55, dir.y) * (1.0 - smoothstep(0.85, 0.95, dir.y))) + vec3(2.4, 2.3, 2.2) * smoothstep(0.72, 0.88, dot(dir, normalize(vec3(-0.5, 0.82, 0.3))))"},tableSize:[512,256]}},Xp={id:"pt",measurement:{camera:{type:"pinhole",fov:{param:"camera.fov",default:.62,min:.3,max:1.4}},maxBounces:20},estimator:{directLighting:"none",russianRoulette:{startDepth:4},accumulation:{type:"average"}},view:{tonemap:{type:"aces"}}},ir=Np(),Kp=Ds(ir);Fp(ir);const Os=document.createElement("style");Os.textContent=`
  [data-layout], #canvas-container { background: ${Kp.bg} !important; }
  #canvas-container { position: fixed !important; inset: 0; }
  .g-bar { z-index: 10; }
  .g-bar label { display: flex; align-items: center; gap: 8px; }
  .g-range { width: 130px; }
  @media (max-width: 640px) { .g-range { width: 100px; } }
`;document.head.appendChild(Os);const ra=new URLSearchParams(location.search),Ve=(e,t)=>ra.has(e)?Number(ra.get(e)):t,Sn=[vt[0],vt[1]-.05,vt[2]],Yp=window.innerWidth/window.innerHeight,Qp=Math.max(5.6,1.45*Cs/(Math.tan(.31)*Math.min(Yp,1))),we={az:Ve("az",.35),el:Ve("el",.12),dist:Ve("dist",Qp)};function Fs(){const e=Math.cos(we.el);return{position:[Sn[0]+we.dist*e*Math.sin(we.az),Sn[1]+we.dist*Math.sin(we.el),Sn[2]+we.dist*e*Math.cos(we.az)],target:Sn}}const rr=ir==="dark";rr&&(In.environment={...In.environment,intensity:.022},In.materials.floor={model:"lambert",albedo:[.62,.6,.57]});const Zp={tonemap:{type:"aces",exposure:Ve("exposure",rr?1.4:2.4)}},aa=Fs(),Jp=Cp({...Xp,view:Zp},aa.position,aa.target);async function ef(){const e=nr.create(document.body,{layout:"fullscreen"});await e.initialize({scene:In,strategies:[Jp],initialParameters:{"bh.mass":Ve("mass",An.default),"disk.tilt":Ve("tilt",$n.default),"disk.glow":Ve("glow",rr?16:60)}});const t=.4;let n=!1,i=0;const r=()=>e.resize(window.innerWidth,window.innerHeight),a=()=>{n||(n=!0,e.resize(Math.max(1,Math.round(window.innerWidth*t)),Math.max(1,Math.round(window.innerHeight*t)))),clearTimeout(i),i=window.setTimeout(()=>{n=!1,r()},280)},s=()=>{const p=Fs();e.setParameters({"camera.position":p.position,"camera.target":p.target})},o=e.getCanvas();o.style.touchAction="none";const l=new Map;let u=0;o.addEventListener("pointerdown",p=>{if(l.set(p.pointerId,{x:p.clientX,y:p.clientY}),o.setPointerCapture(p.pointerId),l.size===2){const[g,x]=[...l.values()];u=Math.hypot(g.x-x.x,g.y-x.y)}}),o.addEventListener("pointermove",p=>{const g=l.get(p.pointerId);if(g){if(l.size===1&&(we.az-=(p.clientX-g.x)*.006,we.el=Math.min(1.35,Math.max(-.05,we.el+(p.clientY-g.y)*.006))),l.set(p.pointerId,{x:p.clientX,y:p.clientY}),l.size===2){const[x,v]=[...l.values()],b=Math.hypot(x.x-v.x,x.y-v.y);u>0&&(we.dist=Math.min(14,Math.max(2.4,we.dist*(u/b)))),u=b}a(),s()}});const c=p=>{l.delete(p.pointerId),l.size<2&&(u=0)};o.addEventListener("pointerup",c),o.addEventListener("pointercancel",c),o.addEventListener("wheel",p=>{p.preventDefault(),we.dist=Math.min(14,Math.max(2.4,we.dist*Math.exp(p.deltaY*.001))),a(),s()},{passive:!1});const d=Bp(),h=(p,g,x)=>{const v=document.createElement("label"),b=document.createElement("span");b.className="g-label",b.textContent=p;const y=document.createElement("input");y.type="range",y.className="g-range",y.min=String(g.min),y.max=String(g.max),y.step="0.001",y.value=String(x),y.addEventListener("input",()=>{a(),e.setParameter(g.param,Number(y.value))}),v.append(b,y),d.appendChild(v)};h("mass",An,Ve("mass",An.default));const m=document.createElement("div");m.className="g-sep",d.appendChild(m),h("tilt",$n,Ve("tilt",$n.default)),window.addEventListener("resize",()=>{n||r()}),r(),s(),e.start(),window.app=e}ef();
