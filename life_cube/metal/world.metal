#include <metal_stdlib>
using namespace metal;

// One slot is one lineage member. Daughter cells occupy contiguous sites along
// its body axis; the adhesion allele sets the maximum number retained.
struct Body { float4 position; float4 axis; uint4 traits; float4 state; float4 velocity; };
struct Params { uint4 sim; float4 camera; float4 focus; float4 patch; };
uint hash32(uint x) { x ^= x>>16; x*=0x7feb352du; x^=x>>15; x*=0x846ca68bu; return x^(x>>16); }
float randomUnit(uint x){return float(hash32(x)>>8)/16777216.;}
// x = elevation, y = moisture, z = local productivity, w = substrate roughness.
constant uint side = 192;
float noise2(float2 uv,uint seed){
    uint2 k=uint2(floor(uv));
    float2 f=fract(uv); f=f*f*(3.-2.*f);
    uint h=k.x*73856093u+k.y*19349663u+seed;
    return mix(mix(randomUnit(h),randomUnit(h+73856093u),f.x),
               mix(randomUnit(h+19349663u),randomUnit(h+93205756u),f.x),f.y);
}
float hills(float2 uv,uint seed){
    return .57*noise2(uv,seed)+.28*noise2(uv*2.13+4.,seed+51)+.15*noise2(uv*4.7+6.,seed+77);
}
// Thicknesses, from bottom to top: gravel, sand, humus, litter.
kernel void landscape(device float4 *map [[buffer(0)]],constant Params &p [[buffer(1)]],device float4 *layers [[buffer(2)]],device float4 *water [[buffer(3)]],uint i [[thread_position_in_grid]]){
    if(i>=side*side)return;
    float2 q=float2(i%side,i/side)/float(side-1);
    uint seed=p.sim.z;
    float2 warp=float2(noise2(q*3.,seed+9),noise2(q*2.7,seed+15));
    float2 uv=2.8*q+.85*warp;
    float elevation=hills(uv,seed);
    float wet=clamp(.65*(1.-elevation)+.65*hills(uv*1.6+9.,seed+31)-.14,0.,1.);
    float fertility=hills(q*11.+warp,seed+123);
    water[i]=float4(wet,0.,0.,0.); // initial moisture, added water, fresh splash, application count
    layers[i]=float4(.055+.045*elevation,.022+.05*(1.-wet),0.,0.);
    map[i]=float4(.40,wet,fertility,noise2(q*28.,seed+6));
}
float4 habitat(device const float4 *map,float2 q){
    float2 t=clamp(q,0.,.99999)*float(side-1);
    uint2 k=uint2(t); uint i=k.y*side+k.x; float2 f=fract(t);
    return mix(mix(map[i],map[i+1],f.x),mix(map[i+side],map[i+side+1],f.x),f.y);
}
float yieldAt(float4 land,float niche){
    return clamp(.08+.74*(1.-smoothstep(.05,.46,abs(land.y-niche)))+.68*(land.z-.45),.02,1.);
}
// Each site shares a food stock. Count biomass before updating the stock so
// all organisms see the same resource map throughout their generation.
kernel void grazing(device const Body *world [[buffer(0)]],device atomic_uint *load [[buffer(1)]],constant Params &p [[buffer(2)]],uint i [[thread_position_in_grid]]){
    if(i>=p.sim.x || world[i].traits.z==0)return;
    uint2 q=uint2(world[i].position.xz*float(side-1));
    atomic_fetch_add_explicit(&load[q.y*side+q.x],world[i].traits.z,memory_order_relaxed);
}
kernel void regrowth(device float4 *map [[buffer(0)]],device atomic_uint *load [[buffer(1)]],device float4 *layers [[buffer(2)]],device atomic_uint *dead [[buffer(3)]],device float4 *water [[buffer(4)]],uint i [[thread_position_in_grid]]){
    if(i>=side*side)return;
    float biomass=float(atomic_exchange_explicit(&load[i],0u,memory_order_relaxed));
    float4 land=map[i];
    float4 stored=water[i];
    stored.y*=.992;
    stored.z*=.86;
    water[i]=stored;
    land.y=mix(stored.x,1.,stored.y);
    map[i].y=land.y;
    float4 soil=layers[i];
    float deposited=.0022*float(atomic_exchange_explicit(&dead[i],0u,memory_order_relaxed));
    float rot=(soil.w+deposited)*(.001+.006*land.y);
    float digested=min(soil.z,.000008*biomass*land.y);
    float mineralised=.00015*soil.z;
    soil.w+=deposited-rot; soil.z+=rot*.63-digested-mineralised;soil.y+=.24*mineralised;
    map[i].x+=deposited-.37*rot-digested-.76*mineralised;
    layers[i]=soil;
    float recovery=.006+.015*land.y+min(.035,soil.z*.5)+.045*stored.y;
    map[i].z=clamp(land.z+recovery*(1.-land.z)-.003*biomass,0.,1.);
}
constant int gridSize=96;
constant float radii[9]={0.,.00245,.00309,.00353,.00389,.00419,.00445,.00469,.00490};
// 0 = rooted lineage, 1 = travelling, 2 = temporarily rooted after watering.
bool travelling(Body b){return b.traits.y==1u;}
float radius(Body b){return b.traits.z<=8u?radii[b.traits.z]:.00490+.00013*float(b.traits.z-8u);}
int3 bucket(float3 pos){return clamp(int3(floor(pos*gridSize)),int3(0),int3(gridSize-1));}
uint bucketIndex(int3 q){return uint(q.x+gridSize*(q.y+gridSize*q.z));}
kernel void indexBodies(device const Body *old [[buffer(0)]],device atomic_uint *heads [[buffer(1)]],
                        device uint *links [[buffer(2)]],constant Params &p [[buffer(3)]],uint i [[thread_position_in_grid]]){
    if(i>=p.sim.x || !old[i].traits.z)return;
    links[i]=atomic_exchange_explicit(&heads[bucketIndex(bucket(old[i].position.xyz))],i,memory_order_relaxed);
}
uint integrate(thread Body &b,device const Body *old,device const uint *heads,device const uint *links,
               device const float4 *map,uint i,float2 drive,float depthGoal){
    uint prey=0xffffffffu;float compression=0.;
    float r=radius(b);
    float3 pos=b.position.xyz, correction=0., impulse=0.;
    float3 v=b.velocity.xyz*.91+float3(drive.x,-.00015,drive.y);
    float range=r+.007;
    float3 pursuit=0.,alignment=0.;float nearby=0.;
    int3 lo=bucket(pos-range),hi=bucket(pos+range);
    for(int z=lo.z;z<=hi.z;z++)for(int y=lo.y;y<=hi.y;y++)for(int x=lo.x;x<=hi.x;x++){
        uint j=heads[bucketIndex(int3(x,y,z))];
        while(j!=0xffffffffu){
            if(j!=i){
                Body other=old[j];
                float3 d=pos-other.position.xyz;
                float squared=dot(d,d), reach=r+radius(other);
                if(travelling(b) && b.traits.z>=3 && squared<range*range && squared>.00000001){
                    if(!travelling(other) && b.state.x<1.6) pursuit-=d*rsqrt(squared);
                    else if(travelling(other) && other.traits.z>=3){alignment+=other.axis.xyz;nearby++;}
                }
                if(squared<reach*reach){
                    if(travelling(b) && b.traits.z>1 && !travelling(other) && other.traits.z && b.state.x<1.6)prey=min(prey,j);
                    float distance=sqrt(squared);
                    compression=max(compression,(reach-distance)/reach);
                    float3 n=distance>.000001?d/distance:float3(i<j?-1.:1.,0.,0.);
                    float share=float(other.traits.z)/float(b.traits.z+other.traits.z);
                    correction+=n*(reach-distance)*share*.72;
                    impulse-=n*min(0.,dot(v-other.velocity.xyz,n))*share;
                }
            }
            j=links[j];
        }
    }
    if(dot(pursuit,pursuit)>.001)v+=.00032*normalize(pursuit);
    if(nearby>0.)v.xz+=.00012*alignment.xz/nearby;
    if(!travelling(b) && b.traits.z>=3)v.xz*=.70;
    v=clamp(v+impulse,-.0025,.0025);
    pos+=v+correction*min(1.,r/max(length(correction),.00001));
    pos.xz=clamp(pos.xz,r,1.-r);
    float2 tex=clamp(pos.xz,0.,.99999)*float(side-1);
    uint2 k=uint2(tex);uint base=k.y*side+k.x;float2 f=fract(tex);
    float4 h=float4(map[base].x,map[base+1].x,map[base+side].x,map[base+side+1].x);
    float height=mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
    float2 grad=float(side-1)*float2(mix(h.y-h.x,h.w-h.z,f.y),mix(h.z-h.x,h.w-h.y,f.x));
    float3 normal=normalize(float3(-grad.x,1.,-grad.y));
    float bottom=height+r/max(.22,normal.y)-depthGoal;
    // Motile wetland specialists suspend in the damp layer above the bed.
    float wet=map[base].y;
    if(travelling(b) && b.position.w>.52 && wet>.52){
        float target=bottom+min(.055,(wet-.52)*.28);
        v.y+=clamp((target-pos.y)*.027,-.00045,.00055);
        pos.y+=clamp((target-pos.y)*.012,-.0003,.0005);
    }
    if(pos.y<bottom){
        pos.y=bottom; v-=normal*min(0.,dot(v,normal));v*=.84;
    }
    b.position.xyz=pos;b.velocity.xyz=v;
    b.velocity.w=mix(b.velocity.w,compression,.28);return prey;
}
kernel void pickGround(device const float4 *map [[buffer(0)]],constant Params &p [[buffer(1)]],
                       constant float4 &cursor [[buffer(2)]],device float4 *brush [[buffer(3)]]){
    float yaw=p.camera.x,pitch=p.camera.w;
    *brush=float4(-2.,-2.,.07,0.);
    for(uint step=0;step<=400;step++){
        float depth=1.1-float(step)*.0055;
        float2 xy=cursor.xy*float2(p.camera.y,1.)*(1.65-depth*.48)/p.camera.z;
        float z=depth*cos(pitch)-xy.y*sin(pitch);
        float2 q=p.focus.xz+float2(xy.x*cos(yaw)+z*sin(yaw),-xy.x*sin(yaw)+z*cos(yaw));
        if(any(q<0.) || any(q>=1.) || ((p.sim.w&2u) && q.y>.503))continue;
        if(p.focus.y+xy.y*cos(pitch)+depth*sin(pitch)<=habitat(map,q).x){
            *brush=float4(q,cursor.w,cursor.z);return;
        }
    }
}
kernel void waterPatch(device float4 *water [[buffer(0)]],constant float4 &brush [[buffer(1)]],uint i [[thread_position_in_grid]]){
    if(i>=side*side || brush.w<=0.)return;
    float2 q=float2(i%side,i/side)/float(side-1);
    float weight=1.-smoothstep(0.,brush.z,distance(q,brush.xy));
    if(weight<=0.)return;
    float4 stored=water[i];
    stored.y+=brush.w*weight*(1.-stored.y);
    stored.z=max(stored.z,weight);
    water[i]=stored;
}
kernel void sculpt(device float4 *map [[buffer(0)]],constant float4 &brush [[buffer(1)]],uint i [[thread_position_in_grid]]){
    if(i>=side*side)return;
    float2 q=float2(i%side,i/side)/float(side-1);
    float weight=1.-smoothstep(0.,brush.z,distance(q,brush.xy));
    map[i].x=clamp(map[i].x+brush.w*weight,.05,.92);
}
kernel void initialise(device Body *out [[buffer(0)]],constant Params &p [[buffer(1)]],device const float4 *map [[buffer(3)]],uint i [[thread_position_in_grid]]){
    if(i>=p.sim.x)return;
    uint h=hash32(i^p.sim.z);
    Body b;
    b.position=float4(randomUnit(h),0.,randomUnit(h+2),.18+.65*randomUnit(h+1));
    uint focus=hash32((i%5u)^p.sim.z);
    float2 center=.20+.60*float2(randomUnit(focus+18),randomUnit(focus+19));
    b.position.xz=center+.065*(b.position.xz-.5);
    b.position.y=habitat(map,b.position.xz).x+.003;
    b.velocity=0.;
    b.axis=float4(normalize(float3(randomUnit(h+3)-.5,randomUnit(h+4)-.5,randomUnit(h+5)-.5)+.0001),0);
    b.traits=uint4(1,randomUnit(h+9)<.24?1u:0u,1,h); // adhesion capacity, motility, cells, lineage
    b.state=float4(.25+randomUnit(h+6)*.5,0,0,randomUnit(h+11)); // energy, age, travel, inherited branching bias
    if(i>=min(320u,p.sim.x)){b.traits.z=0;b.state.x=0.;}
    out[i]=b;
}
// A mature attached crown can send out a living fragment. Source and
// destination derive the same cell transfer from the previous generation.
uint budSize(Body parent){
    return parent.traits.y==2u && parent.traits.z>=8u ? parent.traits.z/3u : 0u;
}
kernel void evolve(device const Body *old [[buffer(0)]],device Body *out [[buffer(1)]],constant Params &p [[buffer(2)]],device const float4 *map [[buffer(3)]],device const uint *heads [[buffer(4)]],device const uint *links [[buffer(5)]],device const float4 *layers [[buffer(6)]],device atomic_uint *dead [[buffer(7)]],device atomic_uint *claims [[buffer(8)]],device const float4 *water [[buffer(9)]],uint i [[thread_position_in_grid]]){
    if(i>=p.sim.x)return;
    Body b=old[i];
    uint h=hash32(i+hash32(p.sim.y^p.sim.z));
    // A one-to-one pairing makes every successful birth debit exactly one parent.
    uint shift=1u+hash32(p.sim.y^p.sim.z)%(p.sim.x-1u);
    if(!b.traits.z){
        uint source=(i+p.sim.x-shift)%p.sim.x;
        Body parent=old[source];
        if(parent.traits.z && parent.state.x>=.96){
            b=parent;
            float localWater=water[uint(parent.position.z*float(side-1))*side+uint(parent.position.x*float(side-1))].y;
            if(randomUnit(h+2)<.24+.22*localWater)
                b.traits.x=uint(clamp(int(b.traits.x)+(randomUnit(h+3)<.71?(randomUnit(h+30)<.35?3:1):-1),1,24));
            if(b.traits.y==2u)b.traits.y=1u; // offspring leave a rooted parent
            b.axis.w=0.;
            if(randomUnit(h+4)<.08)b.traits.y=1-b.traits.y;
            uint budCells=budSize(parent);
            b.traits.z=max(1u,budCells);
            if(budCells>0u){b.traits.y=1u;b.traits.x=max(budCells,b.traits.x);}
            b.traits.w=hash32(h+5);
            b.position.xz=clamp(b.position.xz+.012*(float2(randomUnit(h+6),randomUnit(h+8))-.5),0.,1.);
            b.position.y=max(parent.position.y+.003,habitat(map,b.position.xz).x+.003);
            b.position.w=clamp(b.position.w+.055*(randomUnit(h+7)-.5),.05,.95);
            float2 away=normalize(float2(randomUnit(h+13)-.5,randomUnit(h+14)-.5)+.0001);
            b.velocity=float4(float3(away.x,.35,away.y)*(budCells>0u?.0018:.0005),0.);
            float bias=clamp(parent.state.w+.08*(randomUnit(h+15)-.5),0.,1.);
            b.state=float4(.40,0,0,bias);
        }
        out[i]=b;return;
    }
    if(b.state.x>=.96 && !old[(i+shift)%p.sim.x].traits.z){
        b.traits.z-=budSize(old[i]);b.state.x-=.62;
    }
    float4 land=habitat(map,b.position.xz);
    uint2 patch=uint2(b.position.xz*float(side-1));
    uint tile=patch.y*side+patch.x;
    float damp=water[tile].y;
    // A mobile colony can anchor in a wet patch, feed as a rosette and
    // release when the water recedes. Hysteresis prevents phase flicker.
    if(travelling(b) && b.traits.z>=3u && damp>.42 && b.state.y>10. && randomUnit(h+67)<.08)
        b.traits.y=2u;
    else if(b.traits.y==2u && damp<.16)b.traits.y=1u;
    float resource=yieldAt(land,b.position.w)+.40*damp;
    // axis.w stores the opening of the live feeding crown. A damp colony
    // opens over several ticks and closes gradually as the patch dries.
    float want=(!travelling(b) && b.traits.z>=3) ? clamp(land.y*.42+damp*.85,0.,1.) : 0.;
    b.axis.w=mix(b.axis.w,want,.07);
    b.state.y++;
    float tissue=float(b.traits.z);
    float harvest=sqrt(tissue)+b.axis.w*.32*max(0.,tissue-2.);
    b.state.x+=.035*resource*harvest-.010*tissue;
    float2 drive=0.;
    if(travelling(b) && b.traits.z){
        float2 heading=normalize(b.axis.xz+float2(.0001,0));
        float2 probe=float2(-heading.y,heading.x)*.006;
        float turn=yieldAt(habitat(map,b.position.xz+probe),b.position.w)
                  -yieldAt(habitat(map,b.position.xz-probe),b.position.w);
        heading=normalize(heading+float2(-heading.y,heading.x)*(1.7*turn+.14*(randomUnit(h)-.5)));
        float speed=(.00023+.00085*land.y)*(1.-.45*resource)/sqrt(float(b.traits.z));
        b.axis.xyz=float3(heading.x,0.,heading.y);
        drive=heading*speed*.58;
        b.state.z+=length(b.velocity.xz); b.state.x-=.002;
    }
    float depthGoal=b.position.w<.46 ? layers[tile].w+layers[tile].z*.72 : 0.;
    uint prey=0xffffffffu;
    if(b.traits.z)prey=integrate(b,old,heads,links,map,i,drive,depthGoal);
    uint capacity=b.traits.x;
    if(!travelling(b) && b.traits.x>1u)capacity=min(24u,capacity+uint(5.*damp));
    if(b.state.x>.82 && b.traits.z<capacity){b.traits.z++;b.state.x-=.32;}
    if(b.state.x<0 || b.state.y>220.+float(b.traits.w%250)){
        atomic_fetch_add_explicit(&dead[tile],b.traits.z,memory_order_relaxed);
        prey=0xffffffffu;b.traits.z=0;b.state.x=0.;
    }
    if(prey!=0xffffffffu)atomic_fetch_min_explicit(&claims[prey],i,memory_order_relaxed);
    out[i]=b;
}
// Each prey accepts one contact. Each hunter proposed at most one bite.
// Hunters and prey are disjoint, so awards cannot race with another pair.
kernel void meals(device Body *live [[buffer(0)]],device const uint *claims [[buffer(1)]],
                  device const Body *old [[buffer(2)]],constant Params &p [[buffer(3)]],
                  device atomic_uint *dead [[buffer(4)]],uint i [[thread_position_in_grid]]){
    if(i>=p.sim.x)return;
    uint hunter=claims[i];
    if(hunter==0xffffffffu || live[i].traits.w!=old[i].traits.w || !live[i].traits.z)return;
    float food=min(.24,max(0.,live[i].state.x))+.22;
    live[hunter].state.x+=food*.78;
    live[i].state.x-=min(.24,max(0.,live[i].state.x));live[i].traits.z--;
    if(!live[i].traits.z)live[i].state.x=-1.;
    uint2 q=uint2(live[i].position.xz*float(side-1));
    atomic_fetch_add_explicit(&dead[q.y*side+q.x],1u,memory_order_relaxed);
}
struct Dot {float4 pos [[position]];float size [[point_size]];float4 color;};
float4 project(float3 pos,constant Params &p){
    pos-=p.focus.xyz-.5;
    float angle=p.camera.x, pitch=p.camera.w;
    float x=cos(angle)*pos.x-sin(angle)*pos.z, z=sin(angle)*pos.x+cos(angle)*pos.z;
    float y=pos.y*cos(pitch)-z*sin(pitch), depth=z*cos(pitch)+pos.y*sin(pitch);
    float scale=p.camera.z/(1.65-depth*.48);
    return float4(x*scale/p.camera.y,y*scale,.5-depth*.45,1);
}
struct Ground {float4 pos [[position]];float3 color;};
vertex Ground groundVertex(device const float4 *map [[buffer(0)]],constant Params &p [[buffer(1)]],device const float4 *layers [[buffer(2)]],device const float4 *water [[buffer(3)]],uint id [[vertex_id]]){
    const uint offsets[6]={0,side,1,1,side,side+1};
    uint tile=id/6;
    uint tiles=(side-1)*(side-1);
    bool cut=(p.sim.w&2u)!=0;
    uint edge=cut?side/2:side-1;
    if(tile>=tiles){
        uint face=tile-tiles, band=face/(side-1), x=face%(side-1);
        uint corner=id%6;bool right=corner==2 || corner==3 || corner==5;
        bool lower=corner==1 || corner==4 || corner==5;
        uint column=x+uint(right), idx=edge*side+column;
        float4 soil=layers[idx];float y=map[idx].x;
        for(uint k=0;k<band+uint(lower);k++)y-=soil[3-k];
        const float3 hues[4]={float3(.37,.21,.08),float3(.20,.12,.08),float3(.65,.47,.29),float3(.35,.34,.32)};
        Ground wall;wall.pos=project(float3(float(column)/float(side-1),y,float(edge)/float(side-1))-.5,p);
        wall.color=hues[band]*(.9+.2*map[idx].w);return wall;
    }
    if(tile/(side-1)>=edge){Ground hidden;hidden.pos=float4(3,3,1,1);hidden.color=0;return hidden;}
    uint i=tile/(side-1)*side+tile%(side-1)+offsets[id%6];
    float4 land=map[i];
    float2 q=float2(i%side,i/side)/float(side-1);
    float3 dry=float3(.30,.22,.15), meadow=float3(.16,.27,.15), marsh=float3(.07,.22,.27);
    float3 tint=mix(mix(dry,meadow,smoothstep(.35,.52,land.y)),marsh,smoothstep(.52,.67,land.y));
    // Fresh mineral soil starts pale. Organic cover develops only where the
    // simulated litter and humus stocks actually build up.
    float cover=smoothstep(.0008,.018,layers[i].w+layers[i].z);
    tint=mix(float3(.45,.37,.27)*(.92+.12*land.z),tint*.8,cover);
    float4 damp=water[i];
    tint=mix(tint,tint*.50+float3(.025,.145,.16),damp.y);
    // Brief glints show where the last dose landed. Wetness fades separately.
    float sparkle=pow(randomUnit(i+p.sim.z),18.)*damp.z;
    tint+=sparkle*float3(.32,.68,.74);
    float slope=map[min(i+1,side*side-1)].x-land.x;
    Ground g;g.pos=project(float3(q.x,land.x,q.y)-.5,p);
    g.color=tint*clamp(.93-12.*slope+.18*(land.w-.5),.52,1.42);return g;
}
fragment float4 groundColor(Ground in [[stage_in]]){return float4(in.color,1);}
// Instanced icosahedra with smooth normals; position and radius come from the contact solver.
// Pack just the live cells. The indirect draw and the population readout
// share this count; unused world slots cost no triangles.
kernel void packCells(device const Body *world [[buffer(0)]],device uint *cells [[buffer(1)]],
                      device atomic_uint *args [[buffer(2)]],constant Params &p [[buffer(3)]],uint i [[thread_position_in_grid]]){
    if(i>=p.sim.x)return;
    if(i==0u)atomic_store_explicit(&args[0],p.camera.z>=6.?240u:60u,memory_order_relaxed);
    Body body=world[i];uint size=body.traits.z;
    if(!size)return;
    atomic_fetch_add_explicit(&args[8],size,memory_order_relaxed);
    if(size>1)atomic_fetch_add_explicit(&args[5],1u,memory_order_relaxed);
    atomic_fetch_max_explicit(&args[6],size,memory_order_relaxed);
    if(body.traits.y==2u)atomic_fetch_add_explicit(&args[7],1u,memory_order_relaxed);
    if(p.patch.z>0. && distance(body.position.xz,p.patch.xy)<=p.patch.z){
        atomic_fetch_add_explicit(&args[9],size,memory_order_relaxed);
        if(size>=3u && travelling(body))atomic_fetch_add_explicit(&args[10],1u,memory_order_relaxed);
        if(body.traits.y==2u)atomic_fetch_add_explicit(&args[11],1u,memory_order_relaxed);
    }
    float4 clip=project(body.position.xyz-.5,p);
    float reach=.035*p.camera.z; // conservative bound incl. a fully extended chain
    if(abs(clip.x)>1.+reach/p.camera.y || abs(clip.y)>1.+reach || ((p.sim.w&1u) && size==1u))return;
    uint start=atomic_fetch_add_explicit(&args[1],size,memory_order_relaxed);
    for(uint k=0;k<size;k++)cells[start+k]=32*i+k;
}
struct Shell {float4 pos [[position]];float3 normal;float3 tint;float cells;};
float3 cellSite(Body b,uint cell){
    float count=float(b.traits.z),j=float(cell);
    float agePhase=b.state.y*.19+randomUnit(b.traits.w)*6.28;
    float3 chain=0.,petal=0.;
    if(count>1.){
        float along=j/(count-1.);
        chain=float3((.5-along)*min(15.,count)*.0028,
                     .0008*sin(agePhase-4.*along)*along,
                     .0022*sin(agePhase-7.*along)*along);
    }
    if(cell>0u){
        float tier=floor((j-1.)/8.);
        float petals=min(8.,count-1.-tier*8.);
        float angle=fmod(j-1.,8.)*6.283185/max(1.,petals)+tier*1.9635;
        angle+=.22*sin(j*2.40+b.state.w*5.);
        float asymmetry=.85+.22*sin(angle+b.state.w*6.28);
        float spread=(.0028+.0012*min(j,4.))*(.48+.92*b.axis.w)*asymmetry;
        petal=float3(cos(angle)*spread,.0018+tier*(.0028+.002*b.state.w)+(1.-b.axis.w)*.003,sin(angle)*spread);
        if(tier>0.){
            float parentAngle=fmod(j-1.,8.)*.785398+.22*sin((j-8.)*2.40+b.state.w*5.);
            petal.xz+=.0032*float2(cos(parentAngle),sin(parentAngle));
        }
    }
    float opened=b.traits.y==0u?1.:smoothstep(.015,.55,b.axis.w);
    return mix(chain,petal,opened);
}
vertex Shell shellVertex(device const Body *world [[buffer(0)]],constant Params &p [[buffer(1)]],
                         device const float4 *mesh [[buffer(2)]],device const uint *cells [[buffer(3)]],constant uint &bonds [[buffer(4)]],uint meshIndex [[vertex_id]],uint instance [[instance_id]]){
    uint key=cells[instance],cell=key%32;Body b=world[key/32];float3 n=mesh[meshIndex].xyz;
    float ridge=1.+.045*sin(n.x*3.+n.z*2.+float(cell))*sin(n.y*2.7);
    float squeeze=1.-.36*clamp(b.velocity.w,0.,1.);
    float stretch=1.+min(.4,length(b.velocity.xz)*160.);
    float2 forward=normalize(b.axis.xz+float2(.0001,0)), lateral=float2(-forward.y,forward.x);
    float3 cluster=cellSite(b,cell);
    float count=float(b.traits.z),opened=b.traits.y==0u?1.:smoothstep(.015,.55,b.axis.w);
    float2 footprint=(forward*(n.x*stretch)+lateral*(n.z/stretch))*rsqrt(squeeze);
    float2 offset=forward*cluster.x+lateral*cluster.z;
    float3 pos=b.position.xyz+float3(offset.x,cluster.y,offset.y)+.0023*ridge*float3(footprint.x,n.y*squeeze,footprint.y);
    if(bonds!=0 && cell>0u){
        uint rootCell=cell<=8u?0u:cell-8u;
        float3 parent=mix(cellSite(b,cell-1u),cellSite(b,rootCell),opened);
        float3 halfAxis=.5*(cluster-parent);
        float3 dir=normalize(halfAxis+float3(.000001,0,0));
        float3 transverse=normalize(cross(dir,abs(dir.y)<.8?float3(0,1,0):float3(1,0,0)));
        float thickness=.00115*(1.-.24*b.velocity.w);
        float3 local=.5*(cluster+parent)+halfAxis*n.y+thickness*(transverse*n.x+cross(dir,transverse)*n.z);
        float2 horizontal=forward*local.x+lateral*local.z;
        pos=b.position.xyz+float3(horizontal.x,local.y,horizontal.y);
    }
    Shell o;o.pos=b.traits.z && (!bonds || cell>0u) && (!(p.sim.w&1u) || b.traits.z>1) && (!(p.sim.w&2u) || pos.z<=.535)?project(pos-.5,p):float4(3,3,1,1);
    float2 normXZ=forward*n.x/stretch+lateral*n.z*stretch;
    o.normal=normalize(float3(normXZ.x,n.y/squeeze,normXZ.y));o.cells=float(b.traits.z);
    o.tint=b.traits.z==1?float3(.15,.55,.57):mix(float3(.97,.59,.22),float3(.44,.80,.35),opened);
    if(!travelling(b) && cell>0u)o.tint=mix(o.tint,float3(.80,.96,.46),b.axis.w*.67);
    if(travelling(b) && cell==0u && count>2.)o.tint=float3(1.,.84,.48);
    if(cell>=8u && !travelling(b))o.tint=mix(o.tint,float3(.91,.70,.38),.45);
    if(bonds!=0)o.tint*=.69;
    return o;
}
fragment float4 shellColor(Shell in [[stage_in]]){
    float3 n=normalize(in.normal),light=normalize(float3(-.5,.9,.28));
    float diffuse=clamp(.48+.62*dot(n,light),.14,1.);
    float gloss=.21*pow(max(0.,dot(n,normalize(float3(-.25,.84,.48)))),18.);
    float rim=.060*pow(1.-abs(n.y),3.);
    return float4(in.tint*(.30+.73*diffuse)+float3(.84,.95,.81)*(gloss+rim),1.);
}
