// Recognition and adhesion are inherited independently of diet and birthplace.
export const marks=['янтарная','лазурная','сиреневая','мятная'];
export const markColors=[[1,.79,.19],[.24,.72,1],[.80,.53,1],[.31,.91,.68]];
export const markIndex=b=>Math.min(3,Math.floor(b.genes.signal*4));
export function recognize(a,b){
  return Math.abs(a.genes.signal-b.genes.signal)<.13 &&
    Math.abs(a.genes.shell-b.genes.shell)<.38;
}

// Connected components of retained contacts. The largest surviving fragment
// keeps its identity; joining two old components counts as a merger.
export function regroup(w){
  const groups=[],seen=new Set(),living=new Set(w.animals);
  for(const a of w.animals){
    for(const b of a.bonds){
      if(!living.has(b)||Math.hypot(a.cx-b.cx,a.cy-b.cy,a.cz-b.cz)>3.4){
        a.bonds.delete(b);b.bonds.delete(a);
      }
    }
  }
  for(const a of w.animals){
    if(!a.bonds.size){a.group=null;continue;}
    if(seen.has(a))continue;
    const members=[a],votes=new Map();
    seen.add(a);
    for(const b of members){
      if(b.group)votes.set(b.group.id,(votes.get(b.group.id)||0)+1);
      for(const other of b.bonds)if(!seen.has(other)){seen.add(other);members.push(other);}
    }
    if(members.length>=3)groups.push({members,votes});
    else for(const b of members)b.group=null;
  }
  groups.sort((a,b)=>b.members.length-a.members.length);
  const claimed=new Set();
  for(const g of groups){
    const previous=[...g.votes].filter(([id])=>!claimed.has(id)).sort((a,b)=>b[1]-a[1]);
    g.id=previous[0]?.[0]??++w.groupSerial;
    const merging=previous.filter(([,n])=>n>=2);
    if(merging.length>=2){
      w.mergers++;
      w.lastMerger={time:w.time,ids:merging.map(([id])=>id),id:g.id};
    }
    for(const [id] of previous)claimed.add(id);
    for(const b of g.members)b.group=g;
    delete g.votes;
  }
  w.groups=groups;
}
