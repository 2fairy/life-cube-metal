import AppKit
import MetalKit
import Foundation
import simd

struct Params {
    var sim: SIMD4<UInt32>
    var camera = SIMD4<Float>(0.38,1.5,2.65,0.64)
    var focus = SIMD4<Float>(0.5,0.5,0.5,0)
    var patch = SIMD4<Float>(0,0,0,0)
}
struct Body {
    var position, axis: SIMD4<Float>
    var traits: SIMD4<UInt32>
    var state, velocity: SIMD4<Float>
}
enum Failure: Error { case unavailable(String) }

final class World {
    let device: MTLDevice, queue: MTLCommandQueue
    let initPipe, evolvePipe: MTLComputePipelineState
    let heads, links, vertices, indices, closeIndices: MTLBuffer
    let pickPipe: MTLComputePipelineState
    let brush: MTLBuffer
    let indexPipe, sculptPipe: MTLComputePipelineState
    let layers, deposits, claims: MTLBuffer
    let mealsPipe: MTLComputePipelineState
    let packedCells, drawArgs: MTLBuffer
    let packPipe: MTLComputePipelineState
    let water: MTLBuffer
    let waterPipe: MTLComputePipelineState
    let map: MTLBuffer
    let grazingPipe, regrowthPipe: MTLComputePipelineState
    let biomass: MTLBuffer
    let mapPipe: MTLComputePipelineState
    let groundPipe: MTLRenderPipelineState
    let renderPipe: MTLRenderPipelineState
    var buffers: [MTLBuffer] = []
    var front = 0
    var p: Params
    init(source: String, count: UInt32, seed: UInt32) throws {
        guard let gpu = MTLCreateSystemDefaultDevice(), let q = gpu.makeCommandQueue() else {throw Failure.unavailable("Metal")}
        device = gpu; queue = q
        let lib = try gpu.makeLibrary(source: source, options: nil)
        packedCells=gpu.makeBuffer(length:Int(count)*24*4,options:.storageModePrivate)!
        // MTLDrawIndexedPrimitivesIndirectArguments, followed by two census fields.
        let args:[UInt32]=[60,0,0,0,0,0,0,0,0,0,0,0]
        drawArgs=gpu.makeBuffer(bytes:args,length:48,options:.storageModeShared)!
        packPipe=try gpu.makeComputePipelineState(function:lib.makeFunction(name:"packCells")!)
        heads=gpu.makeBuffer(length:96*96*96*4,options:.storageModePrivate)!
        links=gpu.makeBuffer(length:Int(count)*4,options:.storageModePrivate)!
        indexPipe=try gpu.makeComputePipelineState(function:lib.makeFunction(name:"indexBodies")!)
        pickPipe=try gpu.makeComputePipelineState(function:lib.makeFunction(name:"pickGround")!)
        brush=gpu.makeBuffer(length:16,options:.storageModePrivate)!
        sculptPipe=try gpu.makeComputePipelineState(function:lib.makeFunction(name:"sculpt")!)
        let t:Float=(1+sqrt(5))/2
        let directions:[SIMD3<Float>]=[[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]]
        var points=directions.map{SIMD4<Float>(simd_normalize($0),0)}
        let triangles:[UInt16]=[0,11,5,0,5,1,0,1,7,0,7,10,0,10,11,1,5,9,5,11,4,11,10,2,10,7,6,7,1,8,3,9,4,3,4,2,3,2,6,3,6,8,3,8,9,4,9,5,2,4,11,6,2,10,8,6,7,9,8,1]
        var midpoints=[UInt32:UInt16](), refined=[UInt16]()
        func midpoint(_ a:UInt16,_ b:UInt16)->UInt16 {
            let key=UInt32(min(a,b))*65536+UInt32(max(a,b))
            if let cached=midpoints[key]{return cached}
            let m=points[Int(a)]+points[Int(b)]
            let value=UInt16(points.count);points.append(simd_normalize(m));midpoints[key]=value;return value
        }
        for i in stride(from:0,to:triangles.count,by:3){
            let a=triangles[i],b=triangles[i+1],c=triangles[i+2]
            let ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a)
            refined += [a,ab,ca, b,bc,ab, c,ca,bc, ab,bc,ca]
        }
        closeIndices=gpu.makeBuffer(bytes:refined,length:refined.count*2)!
        vertices=gpu.makeBuffer(bytes:points,length:points.count*16)!
        indices=gpu.makeBuffer(bytes:triangles,length:triangles.count*2)!
        map = gpu.makeBuffer(length:192*192*16,options:.storageModeShared)!
        layers=gpu.makeBuffer(length:192*192*16,options:.storageModeShared)!
        deposits=gpu.makeBuffer(length:192*192*4,options:.storageModePrivate)!
        claims=gpu.makeBuffer(length:Int(count)*4,options:.storageModePrivate)!
        mealsPipe=try gpu.makeComputePipelineState(function:lib.makeFunction(name:"meals")!)
        water=gpu.makeBuffer(length:192*192*16,options:.storageModeShared)!
        waterPipe=try gpu.makeComputePipelineState(function:lib.makeFunction(name:"waterPatch")!)
        biomass = gpu.makeBuffer(length:192*192*4,options:.storageModeShared)!
        grazingPipe = try gpu.makeComputePipelineState(function:lib.makeFunction(name:"grazing")!)
        regrowthPipe = try gpu.makeComputePipelineState(function:lib.makeFunction(name:"regrowth")!)
        mapPipe = try gpu.makeComputePipelineState(function:lib.makeFunction(name:"landscape")!)
        initPipe = try gpu.makeComputePipelineState(function: lib.makeFunction(name:"initialise")!)
        evolvePipe = try gpu.makeComputePipelineState(function: lib.makeFunction(name:"evolve")!)
        let r = MTLRenderPipelineDescriptor()
        r.vertexFunction = lib.makeFunction(name:"shellVertex")
        r.fragmentFunction = lib.makeFunction(name:"shellColor")
        r.colorAttachments[0].pixelFormat = .bgra8Unorm
        r.depthAttachmentPixelFormat = .depth32Float
        renderPipe = try gpu.makeRenderPipelineState(descriptor:r)
        r.vertexFunction = lib.makeFunction(name:"groundVertex");r.fragmentFunction = lib.makeFunction(name:"groundColor")
        groundPipe = try gpu.makeRenderPipelineState(descriptor:r)
        p = Params(sim: SIMD4(count,0,seed,0))
        for _ in 0..<2 {
            guard let b = gpu.makeBuffer(length:Int(count)*MemoryLayout<Body>.stride,options:.storageModeShared) else {throw Failure.unavailable("GPU memory")}
            buffers.append(b)
        }
        try reset(seed)
    }
    func reset(_ seed: UInt32) throws {
        p.sim.y = 0; p.sim.z = seed;p.focus=SIMD4(0.5,0.5,0.5,0);p.camera.z=2.65;p.patch = .zero
        let cmd = queue.makeCommandBuffer()!
        let clear=cmd.makeBlitCommandEncoder()!
        clear.fill(buffer:deposits,range:0..<deposits.length,value:0);clear.endEncoding()
        let ground=cmd.makeComputeCommandEncoder()!
        ground.setComputePipelineState(mapPipe);ground.setBuffer(map,offset:0,index:0)
        ground.setBuffer(layers,offset:0,index:2);ground.setBuffer(water,offset:0,index:3);ground.setBytes(&p,length:MemoryLayout<Params>.stride,index:1)
        ground.dispatchThreads(MTLSize(width:192*192,height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
        ground.endEncoding()
        encode(cmd, initialise:true)
        cmd.commit(); cmd.waitUntilCompleted()
        if let error = cmd.error {throw error}
    }
    func encode(_ cmd: MTLCommandBuffer, initialise: Bool = false) {
        if !initialise {
            let clear=cmd.makeBlitCommandEncoder()!
            clear.fill(buffer:claims,range:0..<claims.length,value:255)
            clear.fill(buffer:heads,range:0..<heads.length,value:255);clear.endEncoding()
            let grid=cmd.makeComputeCommandEncoder()!
            grid.setComputePipelineState(indexPipe);grid.setBuffer(buffers[front],offset:0,index:0)
            grid.setBuffer(heads,offset:0,index:1);grid.setBuffer(links,offset:0,index:2)
            grid.setBytes(&p,length:MemoryLayout<Params>.stride,index:3)
            grid.dispatchThreads(MTLSize(width:Int(p.sim.x),height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
            grid.endEncoding()
            let count=cmd.makeComputeCommandEncoder()!
            count.setComputePipelineState(grazingPipe);count.setBuffer(buffers[front],offset:0,index:0)
            count.setBuffer(biomass,offset:0,index:1);count.setBytes(&p,length:MemoryLayout<Params>.stride,index:2)
            count.dispatchThreads(MTLSize(width:Int(p.sim.x),height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
            count.endEncoding()
            let grow=cmd.makeComputeCommandEncoder()!
            grow.setComputePipelineState(regrowthPipe);grow.setBuffer(map,offset:0,index:0);grow.setBuffer(biomass,offset:0,index:1)
            grow.setBuffer(water,offset:0,index:4);grow.setBuffer(layers,offset:0,index:2);grow.setBuffer(deposits,offset:0,index:3)
            grow.dispatchThreads(MTLSize(width:192*192,height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
            grow.endEncoding()
        }
        let enc = cmd.makeComputeCommandEncoder()!
        let pipe = initialise ? initPipe : evolvePipe
        enc.setComputePipelineState(pipe)
        if initialise {
            enc.setBuffer(buffers[front],offset:0,index:0)
        } else {
            enc.setBuffer(heads,offset:0,index:4);enc.setBuffer(links,offset:0,index:5)
            enc.setBuffer(water,offset:0,index:9);enc.setBuffer(layers,offset:0,index:6);enc.setBuffer(deposits,offset:0,index:7);enc.setBuffer(claims,offset:0,index:8)
            p.sim.y &+= 1
            enc.setBuffer(buffers[front],offset:0,index:0)
            front = 1-front
            enc.setBuffer(buffers[front],offset:0,index:1)
        }
        enc.setBuffer(map,offset:0,index:3)
        enc.setBytes(&p,length:MemoryLayout<Params>.stride,index:initialise ? 1 : 2)
        enc.dispatchThreads(MTLSize(width:Int(p.sim.x),height:1,depth:1),
                            threadsPerThreadgroup:MTLSize(width:min(256,pipe.maxTotalThreadsPerThreadgroup),height:1,depth:1))
        enc.endEncoding()
        if !initialise {
            let feed=cmd.makeComputeCommandEncoder()!
            feed.setComputePipelineState(mealsPipe)
            feed.setBuffer(buffers[front],offset:0,index:0);feed.setBuffer(claims,offset:0,index:1)
            feed.setBuffer(buffers[1-front],offset:0,index:2);feed.setBytes(&p,length:MemoryLayout<Params>.stride,index:3)
            feed.setBuffer(deposits,offset:0,index:4)
            feed.dispatchThreads(MTLSize(width:Int(p.sim.x),height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
            feed.endEncoding()
        }
    }
    func pack(_ cmd: MTLCommandBuffer){
        let clear=cmd.makeBlitCommandEncoder()!
        clear.fill(buffer:drawArgs,range:4..<48,value:0);clear.endEncoding()
        let pack=cmd.makeComputeCommandEncoder()!
        pack.setComputePipelineState(packPipe)
        pack.setBuffer(buffers[front],offset:0,index:0);pack.setBuffer(packedCells,offset:0,index:1)
        pack.setBuffer(drawArgs,offset:0,index:2);pack.setBytes(&p,length:MemoryLayout<Params>.stride,index:3)
        pack.dispatchThreads(MTLSize(width:Int(p.sim.x),height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
        pack.endEncoding()
    }
    func relief() -> Float {
        let mapData=map.contents().bindMemory(to:SIMD4<Float>.self,capacity:192*192)
        var low=Float.infinity, high = -Float.infinity
        for i in 0..<192*192 {low=min(low,mapData[i].x);high=max(high,mapData[i].x)}
        return high-low
    }
    // Read after GPU completion. The live view only samples at a user request.
    func stats() -> (cells:Int, colonies:Int, moving:Int, distance:Float) {
        let ptr = buffers[front].contents().bindMemory(to:Body.self,capacity:Int(p.sim.x))
        var cells=0, colonies=0, moving=0, distance:Float=0
        for i in 0..<Int(p.sim.x) {
            let b=ptr[i]; cells += Int(b.traits.z)
            if b.traits.z>1 {colonies+=1; if b.traits.y==1 && b.state.z>0 {moving+=1;distance+=b.state.z}}
        }
        return (cells,colonies,moving,distance)
    }
}
final class Habitat: MTKView, MTKViewDelegate {
    var world: World!
    var running = true
    var lastReport = ProcessInfo.processInfo.systemUptime
    var frames = 0
    var lastStep = -1.0
    var stepInterval = 0.1
    var info: NSTextField!
    var patchInfo: NSTextField?
    var depthState: MTLDepthStencilState!
    let permits = DispatchSemaphore(value:2)
    var lastPatch:SIMD4<Float>?
    var watering=false
    var waterDose:Float=0.65
    var lastPour = -1.0
    var reported=false
    override var acceptsFirstResponder: Bool {true}
    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}
    func draw(in view: MTKView){
        guard permits.wait(timeout:.now()) == .success else {return}
        guard let drawable=currentDrawable, let desc=currentRenderPassDescriptor else {permits.signal();return}
        let cmd=world.queue.makeCommandBuffer()!
        let time=ProcessInfo.processInfo.systemUptime
        if running && time-lastStep>=stepInterval {world.encode(cmd);lastStep=time}
        world.p.camera.y=Float(drawableSize.width/max(1,drawableSize.height))
        world.pack(cmd)
        let enc=cmd.makeRenderCommandEncoder(descriptor:desc)!
        enc.setDepthStencilState(depthState)
        enc.setRenderPipelineState(world.groundPipe)
        enc.setVertexBuffer(world.map,offset:0,index:0)
        enc.setVertexBytes(&world.p,length:MemoryLayout<Params>.stride,index:1)
        enc.setVertexBuffer(world.layers,offset:0,index:2)
        enc.setVertexBuffer(world.water,offset:0,index:3)
        enc.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:(191*191+4*191)*6)
        enc.setRenderPipelineState(world.renderPipe)
        enc.setVertexBuffer(world.vertices,offset:0,index:2)
        enc.setVertexBuffer(world.buffers[world.front],offset:0,index:0)
        enc.setVertexBytes(&world.p,length:MemoryLayout<Params>.stride,index:1)
        enc.setVertexBuffer(world.packedCells,offset:0,index:3)
        let passes=world.p.camera.z>=6 ? [UInt32(0),1] : [UInt32(0)]
        for var bonds in passes {
            enc.setVertexBytes(&bonds,length:4,index:4)
            enc.drawIndexedPrimitives(type:.triangle,indexType:.uint16,indexBuffer:world.p.camera.z>=6 ? world.closeIndices : world.indices,indexBufferOffset:0,indirectBuffer:world.drawArgs,indirectBufferOffset:0)
        }
        enc.endEncoding()
        if ProcessInfo.processInfo.systemUptime-lastReport>=1 {
            let sample=world.device.makeBuffer(length:48,options:.storageModeShared)!
            let copy=cmd.makeBlitCommandEncoder()!
            copy.copy(from:world.drawArgs,sourceOffset:0,to:sample,destinationOffset:0,size:48);copy.endEncoding()
            let seed=world.p.sim.z,region=world.p.patch
            cmd.addCompletedHandler { [weak self] _ in
                let v=sample.contents().bindMemory(to:UInt32.self,capacity:12)
                let (cells,colonies,largest,rooted)=(v[8],v[5],v[6],v[7])
                let local=(v[9],v[10],v[11])
                DispatchQueue.main.async {
                    guard let self=self,self.world.p.sim.z==seed else{return}
                    if region.z>0 && self.world.p.patch==region {
                        self.patchInfo?.stringValue="На политом участке: "+String(local.0)+" клеток · цепочек "+String(local.1)+" · укоренившихся розеток "+String(local.2)
                    }
                    self.info.stringValue="Биомасса: "+String(cells)+" клеток (старт: "+String(min(320,self.world.p.sim.x))+")    Колонии: "+String(colonies)+"    Крупнейшая: "+String(largest)+" кл.    Укоренилось после полива: "+String(rooted)
                }
            }
        }
        cmd.present(drawable)
        cmd.addCompletedHandler { [permits] _ in permits.signal() };cmd.commit()
        frames += 1
        let now = ProcessInfo.processInfo.systemUptime
        if now-lastReport >= 1 {
            let fps = Int((Double(frames)/(now-lastReport)).rounded())
            window?.title="Life Cube · Metal · Поколение "+String(world.p.sim.y)+" · "+String(fps)+" FPS"
            if lastReport > 0 && !reported { print(window?.title ?? ""); fflush(stdout); reported=true }
            frames=0;lastReport=now
        }
    }
    func paint(_ event:NSEvent, water:Bool=false) {
        let local=convert(event.locationInWindow,from:nil)
        let uv=SIMD2<Float>(Float(2*local.x/bounds.width-1),Float(2*local.y/bounds.height-1))
        var cursor=SIMD4<Float>(uv.x,uv.y,water ? waterDose : (event.modifierFlags.contains(.option) ? -0.009 : 0.009),water ? 0.095 : 0.07)
        let cmd=world.queue.makeCommandBuffer()!, pick=cmd.makeComputeCommandEncoder()!
        pick.setComputePipelineState(world.pickPipe);pick.setBuffer(world.map,offset:0,index:0)
        pick.setBytes(&world.p,length:MemoryLayout<Params>.stride,index:1)
        pick.setBytes(&cursor,length:16,index:2);pick.setBuffer(world.brush,offset:0,index:3)
        let single=MTLSize(width:1,height:1,depth:1)
        pick.dispatchThreads(single,threadsPerThreadgroup:single);pick.endEncoding()
        let edit=cmd.makeComputeCommandEncoder()!
        edit.setComputePipelineState(water ? world.waterPipe : world.sculptPipe)
        edit.setBuffer(water ? world.water : world.map,offset:0,index:0)
        edit.setBuffer(world.brush,offset:0,index:1)
        edit.dispatchThreads(MTLSize(width:192*192,height:1,depth:1),threadsPerThreadgroup:MTLSize(width:128,height:1,depth:1))
        edit.endEncoding()
        if water {
            let spot=world.device.makeBuffer(length:16,options:.storageModeShared)!
            let copy=cmd.makeBlitCommandEncoder()!;copy.copy(from:world.brush,sourceOffset:0,to:spot,destinationOffset:0,size:16);copy.endEncoding()
            let seed=world.p.sim.z
            cmd.addCompletedHandler { [weak self] _ in
                let v=spot.contents().load(as:SIMD4<Float>.self)
                guard v.w>0 else{return}
                DispatchQueue.main.async{guard let self=self,self.world.p.sim.z==seed else{return};self.lastPatch=v;self.world.p.patch=v;self.focusButton?.isEnabled=true}
            }
        }
        cmd.commit()
    }
    override func mouseDown(with event:NSEvent){if !event.modifierFlags.intersection([.shift,.option]).isEmpty {paint(event)} else if watering {paint(event,water:true);lastPour=event.timestamp}}
    override func mouseDragged(with event:NSEvent){if !event.modifierFlags.intersection([.shift,.option]).isEmpty {paint(event);return};if watering {if event.timestamp-lastPour>0.065 {paint(event,water:true);lastPour=event.timestamp};return};world.p.camera.x += Float(event.deltaX)*0.008;world.p.camera.w=max(-1.5,min(1.5,world.p.camera.w+Float(event.deltaY)*0.008))}
    override func scrollWheel(with event:NSEvent){world.p.camera.z=max(0.5,min(30,world.p.camera.z*exp(Float(event.scrollingDeltaY)*0.014)))}
    @objc func pause(_ sender:NSButton){running.toggle();sender.title=running ? "Пауза" : "Продолжить"}
    @objc func newWorld(){do{try world.reset(UInt32.random(in:0...UInt32.max));lastPatch=nil;focusButton?.isEnabled=false;patchInfo?.stringValue=patchPrompt;info.stringValue=legend}catch{info.stringValue=error.localizedDescription}}
    @objc func toggleSingles(_ sender:NSButton){world.p.sim.w=(world.p.sim.w & ~1) | (sender.state == .on ? 1 : 0)}
    var focusButton:NSButton?
    @objc func goToPatch(){
        guard let spot=lastPatch else{return}
        let sync=world.queue.makeCommandBuffer()!;sync.commit();sync.waitUntilCompleted()
        let heights=world.map.contents().bindMemory(to:SIMD4<Float>.self,capacity:192*192)
        let h=heights[Int(spot.y*191)*192+Int(spot.x*191)].x
        world.p.focus=SIMD4(spot.x,h,spot.y,0);world.p.camera.z=18
    }
    @objc func overview(){world.p.focus=SIMD4(0.5,0.5,0.5,0);world.p.camera.z=2.65}
    @objc func toggleWater(_ sender:NSButton){watering=sender.state == .on;window?.invalidateCursorRects(for:self)}
    @objc func dose(_ sender:NSSegmentedControl){waterDose=[Float(0.30),0.65,0.95][sender.selectedSegment]}
    override func resetCursorRects(){super.resetCursorRects();if watering {addCursorRect(bounds,cursor:.crosshair)}}
    @objc func faster(_ sender:NSButton){stepInterval=sender.state == .on ? 0.025 : 0.1}
    @objc func section(_ sender:NSButton){world.p.sim.w=(world.p.sim.w & ~2) | (sender.state == .on ? 2 : 0);if sender.state == .on {world.p.camera.x=0;world.p.camera.w=0.16}}
    @objc func overhead(_ sender:NSButton){world.p.camera.w=sender.state == .on ? 1.56 : 0.64}
    @objc func census(){
        let barrier=world.queue.makeCommandBuffer()!;barrier.commit();barrier.waitUntilCompleted()
        let s=world.stats()
        info.stringValue="Клеток: "+String(s.cells)+"   Колоний: "+String(s.colonies)+"   Подвижных: "+String(s.moving)
    }
}
let patchPrompt="Полейте золотую цепочку. На влажной почве она может укорениться и раскрыться зелёной розеткой."
let legend="Первые одиночные клетки заселяют ровную почву."
func run() throws {
    let args=CommandLine.arguments
    let source=try String(contentsOfFile:args[1],encoding:.utf8)
    let w=try World(source:source,count:UInt32(args[2])!,seed:UInt32(args[3])!)
    let gens=Int(args[4])!
    if gens>0 {
        print("GPU:",w.device.name,"start:",w.stats(),"relief:",w.relief())
        let begin=ProcessInfo.processInfo.systemUptime
        for start in stride(from:0,to:gens,by:32){
            let cmd=w.queue.makeCommandBuffer()!
            for _ in start..<min(start+32,gens){w.encode(cmd)}
            cmd.commit();cmd.waitUntilCompleted();if let e=cmd.error {throw e}
        }
        print("generation",gens,"seconds",ProcessInfo.processInfo.systemUptime-begin,"result:",w.stats(),"relief:",w.relief());return
    }
    let app=NSApplication.shared;app.setActivationPolicy(.regular)
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1120,height:760),styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
    window.isReleasedWhenClosed=false
    let root=NSView(frame:window.contentView!.bounds);window.contentView=root
    let view=Habitat(frame:root.bounds,device:w.device);view.world=w
    view.autoresizingMask=[.width,.height];view.depthStencilPixelFormat = .depth32Float
    let ds=MTLDepthStencilDescriptor();ds.depthCompareFunction = .less;ds.isDepthWriteEnabled=true
    view.depthState=w.device.makeDepthStencilState(descriptor:ds)
    view.clearColor=MTLClearColorMake(0.018,0.032,0.044,1);view.delegate=view;view.preferredFramesPerSecond=60
    root.addSubview(view)
    window.contentMinSize=NSSize(width:540,height:390)
    window.appearance=NSAppearance(named:.darkAqua)
    let info=NSTextField(wrappingLabelWithString:legend);view.info=info
    let controls=NSStackView(views:[
        NSButton(title:"Пауза",target:view,action:#selector(Habitat.pause(_:))),
        NSButton(title:"Новый мир",target:view,action:#selector(Habitat.newWorld)),NSButton(checkboxWithTitle:"Ускорить ×4",target:view,action:#selector(Habitat.faster(_:)))])
    let dose=NSSegmentedControl(labels:["Слабо","Средне","Обильно"],trackingMode:.selectOne,target:view,action:#selector(Habitat.dose(_:)))
    dose.selectedSegment=1;dose.setAccessibilityLabel("Доза воды")
    let focus=NSButton(title:"К поливу",target:view,action:#selector(Habitat.goToPatch));focus.isEnabled=false;view.focusButton=focus
    let irrigation=NSStackView(views:[NSButton(checkboxWithTitle:"Лейка",target:view,action:#selector(Habitat.toggleWater(_:))),dose,focus,NSButton(title:"Весь мир",target:view,action:#selector(Habitat.overview))])
    let filters=NSStackView(views:[
        NSButton(checkboxWithTitle:"Разрез грунта",target:view,action:#selector(Habitat.section(_:))),
        NSButton(checkboxWithTitle:"Только колонии",target:view,action:#selector(Habitat.toggleSingles(_:))),
        NSButton(checkboxWithTitle:"Вид сверху",target:view,action:#selector(Habitat.overhead(_:)))])
    let terrain=NSTextField(wrappingLabelWithString:"Слои сверху вниз: опад → перегной → песок → гравий")
    let patchInfo=NSTextField(wrappingLabelWithString:patchPrompt);view.patchInfo=patchInfo
    let panel=NSStackView(views:[patchInfo,info,controls,irrigation,filters,NSTextField(wrappingLabelWithString:"Лейка: нажмите на грунт или проведите дорожку. Shift — поднять грунт, Option — углубить."),terrain])
    panel.orientation = .vertical;panel.alignment = .leading;panel.spacing=5
    panel.translatesAutoresizingMaskIntoConstraints=false;root.addSubview(panel)
    view.translatesAutoresizingMaskIntoConstraints=false
    NSLayoutConstraint.activate([
        view.leadingAnchor.constraint(equalTo:root.leadingAnchor),view.trailingAnchor.constraint(equalTo:root.trailingAnchor),
        view.topAnchor.constraint(equalTo:root.topAnchor),view.bottomAnchor.constraint(equalTo:panel.topAnchor,constant:-8),
        panel.leadingAnchor.constraint(equalTo:root.leadingAnchor,constant:12),
        panel.trailingAnchor.constraint(equalTo:root.trailingAnchor,constant:-12),
        panel.bottomAnchor.constraint(equalTo:root.bottomAnchor,constant:-10)])
    if let screen=NSScreen.main {
        let area=screen.visibleFrame.insetBy(dx:12,dy:12)
        let size=NSSize(width:min(1120,area.width),height:min(792,area.height))
        window.setFrame(NSRect(x:area.midX-size.width/2,y:area.midY-size.height/2,width:size.width,height:size.height),display:false)
    }
    window.title="Life Cube · Metal";window.makeKeyAndOrderFront(nil);app.activate(ignoringOtherApps:true)
    let observer=NotificationCenter.default.addObserver(forName:NSWindow.willCloseNotification,object:window,queue:.main){_ in NSApp.terminate(nil)}
    withExtendedLifetime((window,observer)){app.run()}
}
do{try run()}catch{fputs("Life Cube: "+String(describing:error)+"\n",stderr);exit(1)}
