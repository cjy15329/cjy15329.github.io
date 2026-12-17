import XCTest

final class WorkbenchUITests: XCTestCase {
    @MainActor
    func testNativePhoneLayoutAndChat() {
        let app = XCUIApplication()
        app.launchEnvironment["WORKBENCH_SIMULATOR_FIXTURE"] = "1"
        app.launch()
        XCTAssertGreaterThanOrEqual(app.windows.firstMatch.frame.width, 430)
        XCTAssertGreaterThanOrEqual(app.windows.firstMatch.frame.height, 900)
        save("01-login-iPhone16ProMax", app)

        let roomCode = app.secureTextFields["房间口令"]
        XCTAssertTrue(roomCode.waitForExistence(timeout: 10))
        roomCode.tap()
        roomCode.typeText("simulator-room")
        let identity = app.secureTextFields["身份密钥"]
        identity.tap()
        identity.typeText("simulator-owner")
        app.buttons["进入房间"].tap()

        let conversation = app.staticTexts["会话 1"]
        XCTAssertTrue(conversation.waitForExistence(timeout: 18))
        save("02-inbox-iPhone16ProMax", app)
        conversation.tap()

        let sample = app.staticTexts["原生聊天验证"]
        XCTAssertTrue(sample.waitForExistence(timeout: 14))
        save("03-thread-iPhone16ProMax", app)
        let thumbnail = app.buttons["查看照片"]
        XCTAssertTrue(thumbnail.waitForExistence(timeout: 10))
        thumbnail.tap()

        let galleryClose = app.buttons["关闭照片"]
        XCTAssertTrue(galleryClose.waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["保存到相册"].exists)
        XCTAssertTrue(app.images["照片，可双指缩放或轻点两下"].waitForExistence(timeout: 12))
        galleryClose.tap()

        let composer = app.descendants(matching: .any)["消息输入框"].firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        composer.tap()
        composer.typeText("native simulator reply")
        app.buttons["发送消息"].tap()
        XCTAssertTrue(app.staticTexts["native simulator reply"].waitForExistence(timeout: 15))
    }

    @MainActor private func save(_ name: String, _ app: XCUIApplication) {
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = name
        capture.lifetime = .keepAlways
        add(capture)
    }
}
