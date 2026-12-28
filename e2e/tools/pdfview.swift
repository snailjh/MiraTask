import PDFKit
import AppKit
let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
print("pages", doc.pageCount); print(doc.string ?? "")
for i in 0..<doc.pageCount { let p = doc.page(at: i)!; let b = p.bounds(for: .mediaBox); let s = 1.5
 let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(b.width*s), pixelsHigh: Int(b.height*s), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
 let g = NSGraphicsContext(bitmapImageRep: rep)!; g.cgContext.setFillColor(.white); g.cgContext.fill(CGRect(x:0,y:0,width:b.width*s,height:b.height*s)); g.cgContext.scaleBy(x: s, y: s); p.draw(with: .mediaBox, to: g.cgContext)
 try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(CommandLine.arguments[2])-\(i+1).png")) }
