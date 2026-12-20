// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "mac-pilot-desktop",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "mac-pilot-desktop", targets: ["mac-pilot-desktop"])
    ],
    targets: [
        .executableTarget(
            name: "mac-pilot-desktop",
            linkerSettings: [
                .linkedFramework("ApplicationServices"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("ImageIO"),
                .linkedFramework("AppKit"),
                .linkedFramework("UniformTypeIdentifiers")
            ]
        )
    ]
)
