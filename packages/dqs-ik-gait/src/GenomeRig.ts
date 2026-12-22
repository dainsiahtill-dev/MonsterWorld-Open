import {Bone, Quaternion, Skeleton, Vector3} from 'three';

export type RigKind='spine'|'neck'|'tail'|'limb'|'wing'|'branch';
export type RigSide='center'|'left'|'right';
export interface RigNodeInput {
  readonly id:string; readonly parentId:string|null; readonly kind:RigKind;
  readonly symmetry:RigSide|'bilateral'; readonly position:readonly [number,number,number]; readonly radius:number;
  /** Optional absolute bind orientation in the document coordinate system; a missing rotation is identity. */
  readonly restRotation?:readonly [number,number,number,number];
  readonly mirrorId?:string;
  /** Optional semantic label on an appendage root supplied by a host classifier. */
  readonly support?:boolean;
  readonly jointLimitDeg?:readonly [number,number];
}
export interface RigMountInput {
  readonly organId:string;readonly anchorNodeId:string;readonly localOffset:readonly [number,number,number];
  readonly rotationQuat:readonly [number,number,number,number];readonly scale:number;readonly mirror:boolean;
}
export interface RigGenome {
  readonly schema:'monster-world.life-genome/v1'; readonly skeleton:{readonly nodes:readonly RigNodeInput[]};
  readonly organs?:readonly RigMountInput[]; readonly lifeHistory?:{readonly severedLimbIds?:readonly string[]};
}
export interface RigJoint {source:RigNodeInput;side:RigSide;parent:number;mirror:number;children:number[];rest:Vector3;bindRotation:Quaternion;bone:Bone}
export interface RigChain {kind:RigKind;indices:number[];side:RigSide;grounded:boolean;phaseOffset:number}
export interface RigMount {source:RigMountInput;bone:number;side:RigSide;offset:Vector3;rotation:Quaternion}
const toThree=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),-Math.PI/2);
const toAuthor=toThree.clone().invert();
const kinds=['spine','neck','tail','limb','wing','branch'];
/** LifeGenome metre coordinates (X,Y,Z-up) to a right-handed Three.js scene. */
export function genomePoint(p:readonly [number,number,number],out=new Vector3()){return out.set(p[0],p[2],-p[1]);}
export function scenePoint(p:Vector3):[number,number,number]{return [p.x,-p.z,p.y];}

export function buildGenomeRig(genome:RigGenome){
  if(genome?.schema!=='monster-world.life-genome/v1'||!Array.isArray(genome.skeleton?.nodes)||!genome.skeleton.nodes.length)
    throw new RangeError('Expected a LifeGenome v1 skeleton');
  const source=genome.skeleton.nodes, byId=new Map<string,RigNodeInput>(), pending=new Set<string>();
  for(const n of source){
    if(!n||typeof n.id!=='string'||!n.id||byId.has(n.id)||!kinds.includes(n.kind)||!['left','right','center','bilateral'].includes(n.symmetry)||
      !Array.isArray(n.position)||n.position.length!==3||!n.position.every(Number.isFinite)||!(Number.isFinite(n.radius)&&n.radius>0))throw new RangeError('Invalid or duplicate rig node');
    byId.set(n.id,n);
  }
  if(source.filter(n=>n.parentId===null).length!==1)throw new RangeError('Expected a single root');
  const ordered:RigNodeInput[]=[],done=new Set<string>();
  function visit(n:RigNodeInput){
    if(done.has(n.id))return;
    if(pending.has(n.id))throw new RangeError('Cyclic skeleton');
    pending.add(n.id);
    if(n.parentId!==null){const parent=byId.get(n.parentId);if(!parent)throw new RangeError('Missing parent '+n.parentId);visit(parent);}
    pending.delete(n.id);done.add(n.id);ordered.push(n);
  }
  for(const node of source)visit(node);
  const severed=new Set(genome.lifeHistory?.severedLimbIds??[]),joints:RigJoint[]=[],slots=new Map<string,number[]>();
  for(const n of ordered){
    if(severed.has(n.id)||(n.parentId!==null&&!slots.has(n.parentId)))continue;
    const sides:RigSide[]=n.symmetry==='bilateral'?['left','right']:[n.symmetry];
    if(n.parentId===null&&sides.length!==1)throw new RangeError('The root cannot be mirrored');
    const siblings:number[]=[];
    for(const side of sides){
      const parents=n.parentId===null?[]:slots.get(n.parentId)!;
      const parent=parents.find(i=>joints[i]!.side===side)??parents.find(i=>joints[i]!.side==='center')??(parents.length===1?parents[0]:undefined);
      if(n.parentId!==null && parent===undefined)throw new RangeError('Ambiguous mirrored parent of '+n.id);
      const rest=genomePoint(n.position);if(side!=='center')rest.x=Math.abs(rest.x)*(side==='left'?-1:1);
      const qr=n.restRotation;if(qr&&(qr.length!==4||!qr.every(Number.isFinite)||Math.hypot(...qr)===0))throw new RangeError('Invalid bind orientation');
      const rotation=qr?new Quaternion(...qr).normalize():new Quaternion();
      if(n.symmetry==='bilateral'&&side==='left')rotation.set(rotation.x,-rotation.y,-rotation.z,rotation.w);
      const bindRotation=rotation.premultiply(toThree).multiply(toAuthor);
      const bone=new Bone();bone.name='joint_'+joints.length;bone.position.copy(rest);bone.quaternion.copy(bindRotation);
      if(parent!==undefined){const host=joints[parent]!,inverse=host.bindRotation.clone().invert();bone.position.sub(host.rest).applyQuaternion(inverse);bone.quaternion.premultiply(inverse);
        host.bone.add(bone);host.children.push(joints.length);}
      siblings.push(joints.length);joints.push({source:n,side,parent:parent??-1,mirror:-1,children:[],rest,bindRotation,bone});
    }
    if(siblings.length===2){joints[siblings[0]!]!.mirror=siblings[1]!;joints[siblings[1]!]!.mirror=siblings[0]!;}
    slots.set(n.id,siblings);
  }
  for(const [i,j] of joints.entries())if(j.source.mirrorId){
    const match=slots.get(j.source.mirrorId);
    if(!match && severed.has(j.source.mirrorId))continue;
    if(match?.length!==1||match[0]===i||joints[match[0]!]!.source.mirrorId!==j.source.id)throw new RangeError('Mirror links must be reciprocal');
    j.mirror=match[0]!;
  }
  if(!joints.length)throw new RangeError('The rig has no live root');
  const root=joints[0]!.bone;root.updateMatrixWorld(true);
  const skeleton=new Skeleton(joints.map(j=>j.bone));
  const chains:RigChain[]=[], trunk=joints.filter(j=>j.source.kind==='spine');
  const trunkHeight=trunk.length?Math.min(...trunk.map(j=>j.rest.y)):joints[0]!.rest.y;
  const globalFloor=Math.min(...joints.map(j=>j.rest.y));
  for(let i=0;i<joints.length;i++){
    const j=joints[i]!,kind=j.source.kind;
    if(j.parent>=0&&joints[j.parent]!.source.kind===kind)continue;
    const nodes:number[]=[];const paths:number[][]=[];
    function descend(k:number){nodes.push(k);const children=joints[k]!.children.filter(c=>joints[c]!.source.kind===kind);
      if(!children.length)paths.push(nodes.slice());else for(const c of children)descend(c);nodes.pop();}
    descend(i);
    // A branched hand or foot remains one appendage. Its lowest terminal is its support candidate.
    paths.sort((a,b)=>joints[a.at(-1)!]!.rest.y-joints[b.at(-1)!]!.rest.y||b.length-a.length);
    const indices=paths[0]!,end=joints[indices.at(-1)!]!;
    const grounded=kind==='limb' && (j.source.support??(end.rest.y<trunkHeight && end.rest.y<=globalFloor+.32*Math.max(0,trunkHeight-globalFloor)));
    const side=j.side==='center'&&Math.abs(j.rest.x)>1e-7?(j.rest.x<0?'left':'right'):j.side;
    chains.push({kind,indices,side,grounded,phaseOffset:0});
  }
  const legs=chains.filter(c=>c.grounded).sort((a,b)=>joints[b.indices[0]!]!.rest.z-joints[a.indices[0]!]!.rest.z||a.side.localeCompare(b.side));
  const scheduled=new Set<RigChain>();let pair=0;
  for(const leg of legs){
    if(scheduled.has(leg))continue;
    const hip=joints[leg.indices[0]!]!;
    const peer=legs.find(c=>c.indices[0]===hip.mirror);
    leg.phaseOffset=.5*((pair+(leg.side==='right'?1:0))%2);scheduled.add(leg);
    if(peer&&!scheduled.has(peer)){peer.phaseOffset=(leg.phaseOffset+.5)%1;scheduled.add(peer);}
    pair++;
  }
  const mounts:RigMount[]=[];
  for(const m of genome.organs??[]){
    const anchors=slots.get(m.anchorNodeId);if(!anchors){if(byId.has(m.anchorNodeId))continue;throw new RangeError('Unknown organ anchor');}
    if(!Number.isFinite(m.scale)||m.scale<=0||m.localOffset.length!==3||!m.localOffset.every(Number.isFinite)||
      m.rotationQuat.length!==4||!m.rotationQuat.every(Number.isFinite))throw new RangeError('Invalid organ transform');
    for(const anchor of (m.mirror?anchors:anchors.slice(-1))){
      const host=joints[anchor]!;
      const sides:RigSide[]=host.side==='center'&&m.mirror&&Math.abs(m.localOffset[0])>1e-8?['left','right']:[host.side];
      for(const side of sides){
        const offset=genomePoint(m.localOffset),rotation=new Quaternion(...m.rotationQuat).normalize();
        if(side==='left'&&m.mirror){offset.x=-Math.abs(offset.x);rotation.set(rotation.x,-rotation.y,-rotation.z,rotation.w);}
        else if(side==='right'&&m.mirror)offset.x=Math.abs(offset.x);
        mounts.push({source:m,bone:anchor,side,offset,rotation:rotation.premultiply(toThree).multiply(toAuthor)});
      }
    }
  }
  const rotations=joints.map(()=>new Quaternion()),restAxis=new Vector3(),posedAxis=new Vector3(),inverse=new Quaternion(),delta=new Quaternion();
  const guides=joints.map(j=>j.children.find(c=>joints[c]!.source.kind===j.source.kind)??j.children[0]??-1);
  /** Pose positions and optional orientation overrides are in the rig's model space. All renderers share these bones. */
  function pose(positions:readonly Vector3[],overrides?:readonly (Quaternion|undefined)[]){
    if(positions.length!==joints.length)throw new RangeError('Expected one position per expanded joint');
    for(let i=0;i<joints.length;i++){
      const j=joints[i]!,q=rotations[i]!,parentQ=j.parent<0?undefined:rotations[j.parent]!;
      if(parentQ)q.copy(parentQ).multiply(inverse.copy(joints[j.parent]!.bindRotation).invert()).multiply(j.bindRotation);else q.copy(j.bindRotation);
      const child=guides[i]!,override=overrides?.[i];
      if(override)q.copy(override).normalize().multiply(j.bindRotation);
      else if(child>=0){
        restAxis.subVectors(joints[child]!.rest,j.rest).applyQuaternion(inverse.copy(j.bindRotation).invert()).applyQuaternion(q);posedAxis.subVectors(positions[child]!,positions[i]!);
        if(restAxis.lengthSq()>0&&posedAxis.lengthSq()>0)q.premultiply(delta.setFromUnitVectors(restAxis.normalize(),posedAxis.normalize()));
      }
      j.bone.position.copy(positions[i]!);j.bone.quaternion.copy(q);
      if(parentQ){inverse.copy(parentQ).invert();j.bone.position.sub(positions[j.parent]!).applyQuaternion(inverse);j.bone.quaternion.premultiply(inverse);}
    }
    root.updateWorldMatrix(true,true);skeleton.update();
  }
  return {root,skeleton,joints,chains,mounts,legs,pose};
}
export type GenomeRig=ReturnType<typeof buildGenomeRig>;
