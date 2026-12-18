// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "WardroomKit",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [
    .library(name: "WardroomKit", targets: ["WardroomKit"])
  ],
  targets: [
    .target(name: "WardroomKit"),
    .testTarget(name: "WardroomKitTests", dependencies: ["WardroomKit"]),
  ]
)
