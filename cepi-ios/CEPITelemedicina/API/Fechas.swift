import Foundation

enum Fechas {
    /// ISO 8601 como la manda el backend: con milisegundos (node-pg) o sin ellos.
    static func iso(_ texto: String?) -> Date? {
        guard let texto else { return nil }
        return (try? Date(texto, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(texto, strategy: Date.ISO8601FormatStyle()))
    }

    /// Un día `YYYY-MM-DD` (lo que manda `<input type="date">`), en el calendario local.
    static func dia(_ texto: String) -> Date? {
        let partes = texto.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard partes.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: partes[0], month: partes[1], day: partes[2]))
    }

    /// «13 dic»; de otro año que el de `today`, «13 dic 2025». Los meses van fijos, como en la web.
    static func shortDay(_ texto: String?, today: Date = .now) -> String? {
        guard let texto, let fecha = dia(texto) else { return nil }
        let months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
        let c = Calendar.current.dateComponents([.year, .month, .day], from: fecha)
        guard let year = c.year, let month = c.month, let day = c.day else { return nil }
        let text = String(format: "%02d", day) + " " + months[month - 1]
        return year == Calendar.current.component(.year, from: today) ? text : "\(text) \(year)"
    }

    static func textoDia(_ fecha: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: fecha)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}
