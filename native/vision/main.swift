// aies-vision — "Mắt Thần" của AI Edit Studio trên macOS: đọc hiểu ảnh/video bằng Apple Vision (offline).
//
// Vào (stdin, JSON):
//   { "items": [{ "id": "a1", "path": "/x/clip.mp4", "kind": "video", "times": [0.5, 3, 6] },
//               { "id": "a2", "path": "/x/anh.jpg", "kind": "image" }],
//     "ocr": "fast" | "accurate" | "off", "maxSize": 640 }
// Ra (stdout): mỗi item một dòng JSON —
//   { "id": "a1", "ok": true, "w": 360, "h": 640,
//     "frames": [{ "t": 0.5, "faces": [[x,y,w,h,conf,roll]], "humans": [[x,y,w,h,conf]],
//                  "text": [{ "s": "MAGIC", "box": [x,y,w,h], "conf": 0.9 }],
//                  "labels": [["people", 0.72]], "salient": [[x,y,w,h]] }] }
// Toạ độ chuẩn hoá 0..1, gốc trên-trái, theo hướng hiển thị (đã xoay theo metadata).
// Biên dịch: swiftc -O native/vision/main.swift -o resources/vision/aies-vision (scripts/build-vision.mjs)

import AVFoundation
import CoreImage
import Foundation
import ImageIO
import Vision

struct Item: Decodable {
  let id: String
  let path: String
  let kind: String
  let times: [Double]?
}

struct Request: Decodable {
  let items: [Item]
  let ocr: String?
  let maxSize: Double?
}

func r3(_ v: Double) -> Double { (v * 1000).rounded() / 1000 }

/// Vision dùng gốc dưới-trái → đổi sang gốc trên-trái
func box(_ b: CGRect) -> [Double] { [r3(b.minX), r3(1 - b.maxY), r3(b.width), r3(b.height)] }

func analyze(_ cg: CGImage, t: Double?, ocr: String) -> [String: Any] {
  let faces = VNDetectFaceRectanglesRequest()
  let humans = VNDetectHumanRectanglesRequest()
  if #available(macOS 12.0, *) { humans.upperBodyOnly = false }
  let cls = VNClassifyImageRequest()
  let sal = VNGenerateAttentionBasedSaliencyImageRequest()
  var reqs: [VNRequest] = [faces, humans, cls, sal]
  let text = VNRecognizeTextRequest()
  if ocr != "off" {
    text.recognitionLevel = ocr == "accurate" ? .accurate : .fast
    text.usesLanguageCorrection = ocr == "accurate"
    let wanted = ["vi-VN", "en-US"]
    if let ok = try? text.supportedRecognitionLanguages() {
      let langs = wanted.filter { ok.contains($0) }
      text.recognitionLanguages = langs.isEmpty ? ["en-US"] : langs
    }
    reqs.append(text)
  }
  let handler = VNImageRequestHandler(cgImage: cg, options: [:])
  try? handler.perform(reqs)
  var out: [String: Any] = [:]
  if let t = t { out["t"] = r3(t) }
  // [x, y, w, h, conf, roll°] — roll: mặt nghiêng trong mặt phẳng ảnh (≈ ±90° = clip quay nghiêng / cờ xoay sai)
  out["faces"] = (faces.results ?? []).map { f -> [Double] in
    var row = box(f.boundingBox) + [r3(Double(f.confidence))]
    if let roll = f.roll { row.append(r3(roll.doubleValue * 180 / Double.pi)) }
    return row
  }
  out["humans"] = (humans.results ?? []).map { box($0.boundingBox) + [r3(Double($0.confidence))] }
  out["labels"] = (cls.results ?? []).filter { $0.confidence > 0.2 }.prefix(8).map { [$0.identifier, r3(Double($0.confidence))] as [Any] }
  out["salient"] = ((sal.results?.first)?.salientObjects ?? []).prefix(3).map { box($0.boundingBox) }
  if ocr != "off" {
    out["text"] = (text.results ?? []).compactMap { o -> [String: Any]? in
      guard let c = o.topCandidates(1).first, c.confidence > 0.3 else { return nil }
      return ["s": c.string, "box": box(o.boundingBox), "conf": r3(Double(c.confidence))]
    }
  } else {
    out["text"] = [] as [Any]
  }
  return out
}

func loadImage(_ path: String, maxSize: Double) -> CGImage? {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
  let opts: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: maxSize,
  ]
  return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
}

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []), let s = String(data: data, encoding: .utf8) else { return }
  FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!)
}

if CommandLine.arguments.contains("--version") {
  print("aies-vision 2")
  exit(0)
}

let input = FileHandle.standardInput.readDataToEndOfFile()
guard let req = try? JSONDecoder().decode(Request.self, from: input) else {
  FileHandle.standardError.write("JSON vào không hợp lệ\n".data(using: .utf8)!)
  exit(2)
}
let ocr = req.ocr ?? "fast"
let maxSize = req.maxSize ?? 640

for item in req.items {
  autoreleasepool {
    if item.kind == "image" {
      // ảnh: đọc chữ kỹ hơn (bao bì, thông số sản phẩm)
      guard let cg = loadImage(item.path, maxSize: max(maxSize, 1280)) else {
        emit(["id": item.id, "ok": false, "error": "không đọc được ảnh"])
        return
      }
      emit(["id": item.id, "ok": true, "w": cg.width, "h": cg.height, "frames": [analyze(cg, t: nil, ocr: ocr == "off" ? "off" : "accurate")]])
      return
    }
    let asset = AVURLAsset(url: URL(fileURLWithPath: item.path))
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: maxSize, height: maxSize)
    let tol = CMTime(seconds: 0.3, preferredTimescale: 600)
    gen.requestedTimeToleranceBefore = tol
    gen.requestedTimeToleranceAfter = tol
    var frames: [[String: Any]] = []
    var w = 0
    var h = 0
    for t in item.times ?? [0.5] {
      guard let cg = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) else { continue }
      w = cg.width
      h = cg.height
      frames.append(analyze(cg, t: t, ocr: ocr))
    }
    if frames.isEmpty {
      emit(["id": item.id, "ok": false, "error": "không trích được khung hình"])
    } else {
      emit(["id": item.id, "ok": true, "w": w, "h": h, "frames": frames])
    }
  }
}
