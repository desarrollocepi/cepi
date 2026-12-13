import Foundation
import Testing
@testable import CEPITelemedicina

/// Aviso de versión nueva (PAPER §44).
@MainActor
struct AppUpdateTests {
    private let json = Data(#"{"ios":{"appStore":"1.6","testFlight":"1.10"},"android":"2.7.9"}"#.utf8)

    @Test func comparaPorNumeros() {
        #expect(AppUpdate.isNewer("1.10", than: "1.9"))
        #expect(AppUpdate.isNewer("2", than: "1.9"))
        #expect(!AppUpdate.isNewer("1.9", than: "1.9"))
        #expect(!AppUpdate.isNewer("1.9.0", than: "1.9"))
        #expect(!AppUpdate.isNewer("1.6", than: "1.9"))
        #expect(!AppUpdate.isNewer("pronto", than: "1.9"))
    }

    @Test func cadaCanalLeeLoSuyo() {
        #expect(AppUpdate.parse(json, channel: .appStore) == "1.6")
        #expect(AppUpdate.parse(json, channel: .testFlight) == "1.10")
        #expect(AppUpdate.parse(Data("<!doctype html>".utf8), channel: .appStore) == nil)
    }

    @Test func avisaSeDescartaYNoInsiste() async {
        var calls = 0
        let update = AppUpdate(installed: "1.9", channel: .testFlight) { calls += 1; return self.json }
        let start = Date(timeIntervalSince1970: 0)
        await update.check(now: start)
        #expect(update.available == "1.10")
        await update.check(now: start.addingTimeInterval(60))
        #expect(calls == 1)
        update.dismiss()
        await update.check(now: start.addingTimeInterval(AppUpdate.checkEvery * 2))
        #expect(update.available == nil)
        #expect(calls == 1)
    }

    @Test func sinRedNoAvisaYVuelveAMirar() async {
        var data: Data?
        let update = AppUpdate(installed: "1.9", channel: .testFlight) { data }
        await update.check()
        #expect(update.available == nil)
        data = json
        await update.check()
        #expect(update.available == "1.10")
    }
}
