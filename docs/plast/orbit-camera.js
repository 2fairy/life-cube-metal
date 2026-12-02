export function axes(longitude,latitude){
  const c=Math.cos(longitude),s=Math.sin(longitude),u=Math.cos(latitude),v=Math.sin(latitude);
  return [[c,0,-s],[-s*v,u,-c*v],[s*u,v,c*u]];
}
