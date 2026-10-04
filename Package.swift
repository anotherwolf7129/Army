// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "HeatCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "HeatCore", targets: ["HeatCore"]),
    ],
    targets: [
        .target(name: "HeatCore"),
        .testTarget(name: "HeatCoreTests", dependencies: ["HeatCore"]),
    ]
)
