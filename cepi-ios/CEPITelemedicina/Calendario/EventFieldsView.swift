import SwiftUI

/// Campos comunes de una cita o cirugía (PAPER §40.5): tipo, fecha, hora, duración, médicos,
/// motivo/procedimiento y notas. Sin «Lugar» (2026-12-04). Los usan el formulario del
/// Calendario y cada fila de «Agendar citas y cirugías» en Evolución. Espejo de EventFields.vue.
/// Va dentro de un `Form`/`Section`.
struct EventFieldsView: View {
    @Binding var row: EventRow
    let members: [MiembroGrupo]
    var membersLoading = false
    var membersError: String?
    /// Reprogramar no cambia el tipo (el PATCH no lo acepta).
    var kindLocked = false

    @State private var doctorFilter = ""

    var body: some View {
        Picker("Tipo", selection: Binding(get: { row.kind }, set: { row.setKind($0) })) {
            ForEach(EventKind.allCases) { Text($0.label).tag($0) }
        }
        .disabled(kindLocked)
        if kindLocked {
            Text("Al reprogramar no se cambia el tipo: cancela y agenda otro")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        DatePicker("Fecha", selection: $row.start, displayedComponents: .date)
        DatePicker("Hora", selection: $row.start, displayedComponents: .hourAndMinute)
        Picker("Duración", selection: $row.duration) {
            ForEach(row.durationOptions, id: \.self) { Text(EventRow.durationText($0)).tag($0) }
        }
        TextField(row.kind.reasonLabel, text: $row.reason, prompt: Text(row.kind.reasonPlaceholder))
            .accessibilityIdentifier("evento.motivo")
        TextField("Notas", text: $row.notes, axis: .vertical)
            .lineLimit(1...4)
        doctors
    }

    @ViewBuilder
    private var doctors: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Médicos").font(.subheadline.weight(.semibold))
            if row.kind == .surgery {
                Text("El primero que marques es el cirujano").font(.caption).foregroundStyle(.secondary)
            }
            TextField("Filtrar por nombre", text: $doctorFilter)
                .textFieldStyle(.roundedBorder)
                .textInputAutocapitalization(.never)
            if membersLoading {
                Text("Cargando médicos…").font(.caption).foregroundStyle(.secondary)
            } else if let membersError {
                Text(membersError).font(.caption).foregroundStyle(.red)
            }
        }
        ForEach(visibleMembers) { member in
            let on = row.doctors.contains(member.usuario)
            Button {
                row.toggleDoctor(member.usuario)
            } label: {
                HStack {
                    Image(systemName: on ? "checkmark.square.fill" : "square")
                        .foregroundStyle(on ? Color.accentColor : Color.secondary)
                    Text(member.nombre ?? member.email ?? "Sin nombre")
                        .foregroundStyle(.primary)
                    Spacer()
                    if row.kind == .surgery && row.doctors.first == member.usuario {
                        Text("cirujano")
                            .font(.caption2.bold())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .background(Capsule().fill(Color.purple))
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on ? .isSelected : [])
        }
    }

    /// Los marcados siempre se ven, aunque el filtro no los nombre.
    private var visibleMembers: [MiembroGrupo] {
        let filter = CalendarFiltering.normalize(doctorFilter)
        return members.filter { m in
            filter.isEmpty || row.doctors.contains(m.usuario)
                || CalendarFiltering.normalize("\(m.nombre ?? "") \(m.email ?? "")").contains(filter)
        }
    }
}

/// «＋ Cita» / «＋ Cirugía» / «Reprogramar»: paciente con buscador y los campos comunes.
struct EventFormSheet: View {
    @State var row: EventRow
    /// Paciente elegido (id y nombre); al reprogramar viene puesto.
    @State var patient: (id: String, name: String)?
    let model: CalendarModel
    let onSaved: () -> Void

    @Environment(Sesion.self) private var sesion
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var results: [Registro] = []
    @State private var searching = false
    @State private var searchError: String?
    @State private var errors: [String] = []

    var body: some View {
        NavigationStack {
            Form {
                Section("Paciente") {
                    if let patient {
                        HStack {
                            Text(patient.name).bold()
                            Spacer()
                            Button("Cambiar") { self.patient = nil }
                        }
                    } else {
                        TextField("Nombre o cédula", text: $query)
                            .textInputAutocapitalization(.never)
                            .accessibilityIdentifier("evento.buscarPaciente")
                        if searching {
                            Text("Buscando…").font(.caption).foregroundStyle(.secondary)
                        } else if let searchError {
                            Text(searchError).font(.caption).foregroundStyle(.red)
                        } else if query.trimmingCharacters(in: .whitespaces).count >= 2 && results.isEmpty {
                            Text("Ningún paciente con «\(query.trimmingCharacters(in: .whitespaces))»")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        ForEach(results) { r in
                            let fila = FilaPaciente(r)
                            Button {
                                patient = (id: fila.id, name: fila.nombre)
                                query = ""
                                results = []
                            } label: {
                                Text("\(fila.nombre)\(Text(fila.cedula.map { " · \($0)" } ?? "").foregroundStyle(.secondary))")
                            }
                        }
                    }
                }
                Section(row.kind == .surgery ? "Cirugía" : "Cita") {
                    EventFieldsView(
                        row: $row, members: model.members, membersLoading: model.membersLoading,
                        membersError: model.membersError, kindLocked: row.eventId != nil
                    )
                }
                if !errors.isEmpty {
                    Section {
                        ForEach(errors, id: \.self) { Text($0).foregroundStyle(.red) }
                    }
                }
            }
            .navigationTitle("\(row.eventId == nil ? "Agendar" : "Reprogramar") \(row.kind == .surgery ? "cirugía" : "cita")")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.busy ? "Guardando…" : "Guardar") {
                        Task {
                            errors = await model.save(row, patientId: patient?.id, api: sesion.api)
                            if errors.isEmpty {
                                onSaved()
                                dismiss()
                            }
                        }
                    }
                    .disabled(model.busy)
                }
            }
            .task { await model.loadMembers(api: sesion.api) }
            // Cada tecla reinicia la espera: se busca cuando el texto se queda quieto.
            .task(id: query) { await search() }
        }
    }

    private func search() async {
        let text = query.trimmingCharacters(in: .whitespaces)
        guard text.count >= 2 else {
            results = []
            searching = false
            return
        }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        searching = true
        searchError = nil
        defer { searching = false }
        do {
            let found = try await sesion.api.buscar(definicion: CEPIAPI.definicionPaciente, texto: text, desde: 0, limite: 8)
            guard !Task.isCancelled else { return }
            results = found
        } catch {
            guard !error.esCancelacion else { return }
            searchError = "No se pudo buscar: \(error.localizedDescription)"
            results = []
        }
    }
}
