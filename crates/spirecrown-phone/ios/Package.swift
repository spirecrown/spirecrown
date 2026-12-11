// swift-tools-version:5.5

import PackageDescription

let package = Package(
  name: "spirecrown-phone",
  platforms: [
    .iOS("16.4")
  ],
  products: [
    .library(name: "spirecrown-phone", type: .static, targets: ["spirecrown-phone"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "spirecrown-phone",
      dependencies: [.byName(name: "Tauri")],
      path: "Sources")
  ]
)
