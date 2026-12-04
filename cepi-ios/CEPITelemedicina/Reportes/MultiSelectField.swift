import SwiftUI

/// Selección múltiple con búsqueda (PAPER §41): OR entre los elegidos, AND con los demás
/// filtros. Las opciones vienen dadas (diagnósticos, médicos, ciudades) o se buscan en el
/// servidor (pacientes). Espejo de MultiSelectSearch.vue.
struct MultiSelectField: View {
    let title: String
    @Binding var selection: [ReportChoice]
    var options: [ReportChoice] = []
    var search: (@MainActor (String) async throws -> [ReportChoice])?
    var loading = false
    var error: String?
    var prompt = "Buscar"
    var emptyText = "Nada coincide"

    var body: some View {
        NavigationLink {
            MultiSelectList(
                title: title, selection: $selection, options: options, search: search,
                loading: loading, error: error, prompt: prompt, emptyText: emptyText
            )
        } label: {
            LabeledContent(title) {
                Text(summary).foregroundStyle(selection.isEmpty ? .secondary : .primary).lineLimit(1)
            }
        }
    }

    private var summary: String {
        switch selection.count {
        case 0: "Todos"
        case 1: selection[0].label
        default: "\(selection.count) elegidos"
        }
    }
}

private struct MultiSelectList: View {
    let title: String
    @Binding var selection: [ReportChoice]
    let options: [ReportChoice]
    let search: (@MainActor (String) async throws -> [ReportChoice])?
    let loading: Bool
    let error: String?
    let prompt: String
    let emptyText: String

    @State private var query = ""
    @State private var found: [ReportChoice] = []
    @State private var searching = false
    @State private var searchError: String?

    var body: some View {
        List {
            if !selection.isEmpty {
                Section("Elegidos") {
                    ForEach(selection) { choice in row(choice) }
                    Button("Quitar todos", role: .destructive) { selection = [] }
                }
            }
            Section {
                if loading {
                    Text("Cargando…").foregroundStyle(.secondary)
                } else if let error {
                    Text(error).foregroundStyle(.red)
                } else if let searchError {
                    Text(searchError).foregroundStyle(.red)
                } else if searching {
                    Text("Buscando…").foregroundStyle(.secondary)
                } else if search != nil && query.trimmingCharacters(in: .whitespaces).count < 2 {
                    Text("Escribe al menos 2 letras").foregroundStyle(.secondary)
                } else if visible.isEmpty {
                    Text(emptyText).foregroundStyle(.secondary)
                }
                ForEach(visible.filter { c in !selection.contains { $0.value == c.value } }) { choice in row(choice) }
            }
        }
        .navigationTitle(title)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: prompt)
        .task(id: query) { await runSearch() }
    }

    private var visible: [ReportChoice] {
        if search != nil { return found }
        let q = CalendarFiltering.normalize(query)
        guard !q.isEmpty else { return options }
        return options.filter { CalendarFiltering.normalize("\($0.label) \($0.hint ?? "")").contains(q) }
    }

    private func row(_ choice: ReportChoice) -> some View {
        let on = selection.contains { $0.value == choice.value }
        return Button {
            if on { selection.removeAll { $0.value == choice.value } } else { selection.append(choice) }
        } label: {
            HStack {
                Image(systemName: on ? "checkmark.square.fill" : "square")
                    .foregroundStyle(on ? Color.accentColor : Color.secondary)
                VStack(alignment: .leading) {
                    Text(choice.label).foregroundStyle(.primary)
                    if let hint = choice.hint { Text(hint).font(.caption).foregroundStyle(.secondary) }
                }
            }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func runSearch() async {
        guard let search else { return }
        let text = query.trimmingCharacters(in: .whitespaces)
        guard text.count >= 2 else {
            found = []
            return
        }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        searching = true
        searchError = nil
        defer { searching = false }
        do {
            let result = try await search(text)
            guard !Task.isCancelled else { return }
            found = result
        } catch {
            guard !error.esCancelacion else { return }
            searchError = "No se pudo buscar: \(error.localizedDescription)"
        }
    }
}
