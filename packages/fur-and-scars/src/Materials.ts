import { Color, DoubleSide, ShaderMaterial, Vector3 } from 'three';
export function createFurMaterial(visible: number, rootColor = '#35273f', tipColor = '#e3ad77') {
  const material = new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      visible: { value: visible },
      fade: { value: 24 },
      widthScale: { value: 1 },
      rootColor: { value: new Color(rootColor) },
      tipColor: { value: new Color(tipColor) },
      lightDirection: { value: new Vector3(-0.45, 0.78, 0.48).normalize() },
    },
    vertexShader: `uniform float visible,fade,widthScale;attribute vec3 strandOffset;attribute vec3 strandTangent;attribute vec3 rootNormal;attribute float rank,along,across;varying vec3 T,P,N;varying float ordinal,h,lateral,strandOpacity;
      void main(){vec4 wp=modelMatrix*vec4(position+strandOffset*(widthScale-1.),1.);P=wp.xyz;T=mat3(modelMatrix)*strandTangent;N=mat3(modelMatrix)*rootNormal;ordinal=rank;strandOpacity=smoothstep(0.,max(1.,fade),visible-rank);h=along;lateral=across;gl_Position=projectionMatrix*viewMatrix*wp;}`,
    fragmentShader: `uniform vec3 rootColor,tipColor,lightDirection;varying vec3 T,P,N;varying float ordinal,h,lateral,strandOpacity;
      float lobe(vec3 t,vec3 n,vec3 H,float shift,float power){
        float d=dot(normalize(t+shift*n),H);return smoothstep(-1.,0.,d)*pow(sqrt(max(0.,1.-d*d)),power);}
      void main(){float opacity=strandOpacity*1.-smoothstep(.25,1.,abs(lateral));if(opacity<=.002)discard;
      vec3 t=normalize(T),l=normalize(lightDirection),v=normalize(cameraPosition-P),halfDir=normalize(l+v);
      vec3 n=normalize(N);float diff=sqrt(max(0.,1.-(dot(t,l)*dot(t,l))));
      float melanin=.68+.34*fract(ordinal*.61803399);
      vec3 col=melanin*mix(rootColor,tipColor,sqrt(h))*(.38+.74*diff)
        +vec3(.72,.52,.33)*lobe(t,n,halfDir,-.18,44.)*.38+vec3(.29,.36,.55)*lobe(t,n,halfDir,.30,17.)*.22;
      gl_FragColor=vec4(col,opacity);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  // Earlier ribbon geometries supply centre-line shading and use their original baked width.
  Object.assign(material.defaultAttributeValues, { strandOffset: [0, 0, 0] });
  return material;
}
