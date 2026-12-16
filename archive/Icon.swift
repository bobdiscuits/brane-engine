// Render the existing Brane orbit mark with the system graphics library.
// No application, window, input or third-party assets are needed.
import AppKit

func image(_ width: Int) throws -> Data {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width,
        pixelsHigh: width, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
        isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
          let context = NSGraphicsContext(bitmapImageRep: rep) else { throw CocoaError(.fileWriteUnknown) }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    defer { NSGraphicsContext.restoreGraphicsState() }
    let ctx = context.cgContext
    let k = CGFloat(width)/1024
    ctx.scaleBy(x:k,y:k)
    let base = NSBezierPath(roundedRect:NSRect(x:85,y:85,width:854,height:854),
                            xRadius:189,yRadius:189)
    NSGradient(starting:NSColor(srgbRed:0.11,green:0.19,blue:0.24,alpha:1),
               ending:NSColor(srgbRed:0.035,green:0.064,blue:0.10,alpha:1))!.draw(in:base,angle:-75)
    NSColor(srgbRed:0.25,green:0.4,blue:0.44,alpha:1).setStroke()
    base.lineWidth=9
    base.stroke()
    let mint = NSColor(srgbRed:0.45,green:0.91,blue:0.86,alpha:1)
    mint.setStroke()
    ctx.translateBy(x:512,y:512)
    for angle: CGFloat in [-40,40] {
        ctx.saveGState()
        ctx.rotate(by:angle * .pi / 180)
        let orbit=NSBezierPath(ovalIn:NSRect(x:-350,y:-143,width:700,height:286))
        orbit.lineWidth = width<64 ? 51 : 39
        orbit.stroke()
        ctx.restoreGState()
    }
    NSColor(srgbRed:1,green:0.72,blue:0.49,alpha:1).setFill()
    NSBezierPath(ovalIn:NSRect(x:-62,y:-62,width:124,height:124)).fill()
    context.flushGraphics()
    guard let output = rep.representation(using:.png,properties:[:]) else {
        throw CocoaError(.fileWriteUnknown)
    }
    return output
}

let sizes = [("ic07",128),("ic08",256),("ic09",512),("ic10",1024),
             ("ic11",32),("ic12",64),("ic13",256),("ic14",512)]
func block(_ name: String, _ body: Data) -> Data {
    var n = UInt32(8+body.count).bigEndian
    return Data(name.utf8) + Data(bytes:&n,count:4) + body
}
var packed = Data()
for (name,size) in sizes { packed.append(block(name,try image(size))) }
try block("icns",packed).write(to:URL(fileURLWithPath:CommandLine.arguments[1]),options:.withoutOverwriting)
