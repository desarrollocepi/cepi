import Observation
import SwiftUI

/// «Agendar citas y cirugías» y «Próximas citas y cirugías» del paciente, en su Evolución
/// (PAPER §40.5). Espejo de AgendarEventos.vue y del bloque de EvolucionPaciente.vue.
@MainActor
@Observable
final class PatientAgendaModel {
    let patientId: String
    var rows: [EventRow] = []
    private(set) var scheduling = false
    private(set) var notice: String?
    private(set) var noticeIsError = false
    private(set) var members: [MiembroGrupo] = []
    private(set) var membersLoading = false
    private(set) var membersError: String?
    private(set) var upcoming: [CalendarEvent] = []
    private(set) var upcomingLoading = false
    private(set) var upcomingError: String?

    init(patientId: String) {
        self.patientId = patientId
    }

    /// Fila nueva: una cita con quien agenda; la fecha, la de la fila anterior o hoy.
    func addRow(myId: String?, today: String = CalendarDates.day(.now)) {
        let day = rows.last.map { CalendarDates.day($0.start) } ?? today
        rows.append(EventRow(kind: .appointment, day: day, myId: myId))
        notice = nil
    }

    func removeRow(_ id: UUID) {
        rows.removeAll { $0.id == id }
    }

    /// Marca los errores de cada fila; devuelve si todas se pueden guardar.
    func validateRows() -> Bool {
        var ok = true
        for i in rows.indices {
            let errs = rows[i].validate()
            rows[i].error = errs.isEmpty ? nil : errs.joined(separator: " ")
            if !errs.isEmpty { ok = false }
        }
        return ok
    }

    /// Crea un evento por fila. Las que salen bien se quitan; las que fallan se quedan con su
    /// error para reintentar. Devuelve si quedó todo agendado.
    @discardableResult
    func schedule(episodeId: String?, api: CEPIAPI) async -> Bool {
        guard !rows.isEmpty, !scheduling else { return false }
        guard validateRows() else {
            noticeIsError = true
            notice = "Revisa las filas marcadas en rojo."
            return false
        }
        scheduling = true
        notice = nil
        noticeIsError = false
        defer { scheduling = false }
        var extra: [String: JSONValor] = [:]
        if let episodeId { extra["episode_id"] = .texto(episodeId) }
        let pending = rows
        var failed: [EventRow] = []
        for var row in pending {
            do {
                try await api.createCalendarEvent(row.payload(entityId: patientId, extraData: extra))
            } catch {
                row.error = "No se pudo agendar: \(error.localizedDescription)"
                failed.append(row)
            }
        }
        rows = failed
        let ok = pending.count - failed.count
        if failed.isEmpty {
            notice = ok == 1 ? "Se agendó 1 evento en el calendario." : "Se agendaron \(ok) eventos en el calendario."
        } else {
            noticeIsError = true
            notice = "No se pudieron agendar \(failed.count) de \(pending.count): quedan para volver a intentar con «Agendar»."
        }
        if ok > 0 { await loadUpcoming(api: api) }
        return failed.isEmpty
    }

    func loadMembers(api: CEPIAPI) async {
        guard members.isEmpty, !membersLoading else { return }
        membersLoading = true
        membersError = nil
        defer { membersLoading = false }
        do {
            members = try await api.miembros(grupo: "todos")
        } catch {
            membersError = "No se pudieron cargar los médicos: \(error.localizedDescription)"
        }
    }

    /// Las citas y cirugías de los próximos 90 días, sin las canceladas, por hora.
    func loadUpcoming(api: CEPIAPI, now: Date = .now) async {
        upcomingLoading = true
        upcomingError = nil
        defer { upcomingLoading = false }
        let from = CalendarDates.day(now)
        let to = CalendarDates.day(Calendar.current.date(byAdding: .day, value: 90, to: now) ?? now)
        do {
            let list = try await api.calendarEvents(from: from, to: to, entityId: patientId)
            upcoming = Self.upcoming(list.data)
        } catch {
            guard !error.esCancelacion else { return }
            upcomingError = "No se pudieron cargar las citas y cirugías: \(error.localizedDescription)"
        }
    }

    static func upcoming(_ events: [CalendarEvent]) -> [CalendarEvent] {
        events.filter { !$0.isCancelled }.sorted { $0.startsAt < $1.startsAt }
    }
}

/// El bloque en la Evolución: el botón para agendar y las próximas del paciente. Solo se
/// muestra a quien puede leer o escribir el calendario (excepción de permisos).
struct PatientAgendaView: View {
    let patientId: String
    /// La ficha abierta: el evento queda ligado a ella.
    let episodeId: String?

    @Environment(Sesion.self) private var sesion
    @Environment(AppNavigation.self) private var navigation: AppNavigation?
    @State private var model: PatientAgendaModel
    @State private var editing = false

    init(patientId: String, episodeId: String?) {
        self.patientId = patientId
        self.episodeId = episodeId
        _model = State(initialValue: PatientAgendaModel(patientId: patientId))
    }

    private var permissions: [String] { sesion.usuario?.permissions ?? [] }
    private func has(_ p: String) -> Bool { permissions.contains(p) || permissions.contains("*:*:*:*") }
    private var canWrite: Bool { has("calendar:write") }
    private var canRead: Bool { has("calendar:read") || canWrite }

    var body: some View {
        if canRead || canWrite {
            VStack(alignment: .leading, spacing: 10) {
                if canWrite {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Agendar citas y cirugías").font(.subheadline.weight(.semibold))
                        Button {
                            if model.rows.isEmpty { model.addRow(myId: sesion.usuario?.id) }
                            editing = true
                        } label: {
                            Label(model.rows.isEmpty ? "＋ Agregar cita o cirugía" : "Seguir agendando (\(model.rows.count))",
                                  systemImage: "calendar.badge.plus")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("evolucion.agendar")
                        if let notice = model.notice {
                            Text(notice).font(.caption).foregroundStyle(model.noticeIsError ? .red : .green)
                        }
                    }
                }
                if canRead { upcomingList }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
            .task(id: patientId) { await model.loadUpcoming(api: sesion.api) }
            .sheet(isPresented: $editing) {
                AgendaRowsSheet(model: model, episodeId: episodeId)
                    .environment(sesion)
            }
        }
    }

    @ViewBuilder
    private var upcomingList: some View {
        Text("Próximas citas y cirugías").font(.subheadline.weight(.semibold))
        if let error = model.upcomingError {
            Text(error).font(.caption).foregroundStyle(.red)
        } else if model.upcoming.isEmpty {
            Text(model.upcomingLoading ? "Cargando…" : "Sin citas ni cirugías agendadas en los próximos 90 días")
                .font(.caption).foregroundStyle(.secondary)
        }
        ForEach(model.upcoming) { e in
            let day = CalendarDates.day(iso: e.startsAt) ?? ""
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(e.kind == "cirugia" ? "Cirugía" : "Cita")
                        .font(.caption2.bold())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .background(Capsule().fill(e.kind == "cirugia" ? Color.purple : Color.blue))
                    Text("\(day) · \(CalendarDates.time(iso: e.startsAt))–\(CalendarDates.time(iso: e.endsAt))")
                        .font(.caption.monospacedDigit())
                }
                Text(e.reason.isEmpty ? e.title : e.reason).font(.footnote)
                let meta = [e.participants.compactMap(\.name).joined(separator: ", "), e.location ?? "", e.isDone ? "realizada" : ""]
                    .filter { !$0.isEmpty }.joined(separator: " · ")
                if !meta.isEmpty { Text(meta).font(.caption).foregroundStyle(.secondary) }
                Button("Ver en el calendario") { navigation?.showCalendar(day: day) }
                    .font(.caption)
                    .disabled(navigation == nil || day.isEmpty)
                    .accessibilityHint("Abrir ese día en el Calendario")
            }
            .padding(.vertical, 2)
        }
    }
}

/// Las filas por agendar, cada una con los campos comunes, «✕ Quitar», «＋ Agregar otra» y
/// «Agendar».
private struct AgendaRowsSheet: View {
    @Bindable var model: PatientAgendaModel
    let episodeId: String?

    @Environment(Sesion.self) private var sesion
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Cada participante recibe el aviso.").font(.caption).foregroundStyle(.secondary)
                }
                ForEach($model.rows) { $row in
                    Section {
                        EventFieldsView(
                            row: $row, members: model.members, membersLoading: model.membersLoading,
                            membersError: model.membersError
                        )
                        if let error = row.error {
                            Text(error).font(.caption).foregroundStyle(.red)
                        }
                    } header: {
                        HStack {
                            Text("\((model.rows.firstIndex { $0.id == row.id } ?? 0) + 1). \(row.kind.label)")
                            Spacer()
                            Button("✕ Quitar", role: .destructive) { model.removeRow(row.id) }
                                .font(.caption)
                                .disabled(model.scheduling)
                        }
                    }
                }
                Section {
                    Button(model.rows.isEmpty ? "＋ Agregar cita o cirugía" : "＋ Agregar otra") {
                        model.addRow(myId: sesion.usuario?.id)
                    }
                    .disabled(model.scheduling)
                    if let notice = model.notice {
                        Text(notice).font(.caption).foregroundStyle(model.noticeIsError ? .red : .green)
                    }
                }
            }
            .navigationTitle("Agendar citas y cirugías")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.scheduling ? "Agendando…" : "Agendar") {
                        Task {
                            if await model.schedule(episodeId: episodeId, api: sesion.api) { dismiss() }
                        }
                    }
                    .disabled(model.scheduling || model.rows.isEmpty)
                }
            }
            .task { await model.loadMembers(api: sesion.api) }
        }
    }
}
