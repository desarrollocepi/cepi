import SwiftUI

/// Calendario (PAPER §40): citas y cirugías (eventos con hora y médicos), los próximos
/// controles de la ficha (§33, solo lectura) y los turnos (§32), que se gestionan aquí desde
/// que Turnos dejó de ser una sección aparte (§32.3). Reemplaza a Controles. Referencia de
/// comportamiento: `Calendario.vue`.
struct CalendarView: View {
    enum Mode: Hashable { case month, weeks }

    @Environment(Sesion.self) private var sesion
    @Environment(AppNavigation.self) private var navigation: AppNavigation?
    @State private var model = CalendarModel()
    @State private var opener = PatientOpener()
    @State private var section: PacienteView.Seccion = .ficha
    @State private var mode: Mode = .month
    @State private var detail: CalendarEvent?
    @State private var form: EventFormRequest?
    @State private var assigning: ShiftAssignRequest?

    var body: some View {
        NavigationStack {
            List {
                headerSection
                if !model.errors.isEmpty {
                    Section {
                        ForEach(model.errors, id: \.self) { Text($0).foregroundStyle(.red) }
                        Button("Reintentar") { Task { await model.load(api: sesion.api) } }
                    }
                }
                if mode == .month {
                    gridSection
                    agendaSection
                } else {
                    weeksSections
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Calendario")
            .navigationBarTitleDisplayMode(.inline)
            .refreshable { await Task { await reload() }.value }
            .safeAreaInset(edge: .bottom) { noticeBar }
            .patientDestination(opener, section: $section, onListChanged: { await model.load(api: sesion.api) })
            .sheet(item: $detail) { event in
                EventDetailSheet(
                    event: event, patient: model.patientName(event), canWrite: canWrite, model: model,
                    onOpenPatient: { id in
                        detail = nil
                        section = .ficha
                        Task { await opener.open(id, name: model.patientName(event), api: sesion.api) }
                    },
                    onReschedule: {
                        detail = nil
                        form = EventFormRequest(
                            row: EventRow(event: event),
                            patient: event.entityId.map { (id: $0, name: model.patientName(event) ?? "Paciente") }
                        )
                    }
                )
                .environment(sesion)
            }
            .sheet(item: $form) { request in
                EventFormSheet(row: request.row, patient: request.patient, model: model) {}
                    .environment(sesion)
            }
            .sheet(item: $assigning) { request in
                ShiftAssignSheet(request: request, model: model)
                    .environment(sesion)
                    .presentationDetents([.medium])
            }
        }
        // Otra org es otro calendario y otros grupos.
        .task(id: sesion.usuario?.orgActiva) {
            await model.loadGroups(api: sesion.api)
            await reload()
        }
        .task(id: model.shifts.selectedGroup) {
            model.clearNotice()
            model.shifts.selection = [:]
            await reload()
        }
        .task(id: model.month) { await model.load(api: sesion.api) }
        // «Ver en el calendario» desde la Evolución.
        .task(id: navigation?.calendarDay) {
            guard let day = navigation?.calendarDay else { return }
            navigation?.calendarDay = nil
            opener.opened = nil
            mode = .month
            model.go(to: day)
        }
    }
}

/// Lo que abre el formulario: una fila nueva o reprogramada y su paciente.
struct EventFormRequest: Identifiable {
    let id = UUID()
    let row: EventRow
    let patient: (id: String, name: String)?
}

struct ShiftAssignRequest: Identifiable {
    let id = UUID()
    let from: String
    let to: String
}

private extension CalendarView {
    var permissions: [String] { sesion.usuario?.permissions ?? [] }
    func has(_ p: String) -> Bool { permissions.contains(p) || permissions.contains("*:*:*:*") }
    /// Lo que nunca se podrá hacer se oculta (excepción de permisos).
    var canWrite: Bool { has("calendar:write") }
    var canManageShifts: Bool { has("groups:manage_shifts") }
    var myId: String? { sesion.usuario?.id }

    func reload() async {
        if model.shifts.groups.isEmpty { await model.loadGroups(api: sesion.api) }
        async let month: Void = model.load(api: sesion.api)
        async let weeks: Void = model.shifts.load(api: sesion.api)
        _ = await (month, weeks)
    }

    // MARK: Cabecera

    var headerSection: some View {
        @Bindable var model = model
        @Bindable var shifts = model.shifts
        return Section {
            Picker("Vista", selection: $mode) {
                Text("Mes").tag(Mode.month)
                Text("Turnos por semana").tag(Mode.weeks)
            }
            .pickerStyle(.segmented)

            if mode == .month {
                HStack {
                    Button { model.move(-1) } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel("Mes anterior")
                    Spacer()
                    Text(model.monthTitle).font(.headline)
                    if model.loading { ProgressView().controlSize(.small) }
                    Spacer()
                    Button { model.move(1) } label: { Image(systemName: "chevron.right") }
                        .accessibilityLabel("Mes siguiente")
                }
                .buttonStyle(.borderless)
                HStack {
                    Button("Hoy") { model.goToToday() }
                        .disabled(model.isAtToday)
                        .accessibilityHint(model.isAtToday ? "Ya estás en hoy" : "Ir a hoy")
                    Spacer()
                    Toggle("Solo míos", isOn: $model.onlyMine)
                        .fixedSize()
                }
                .buttonStyle(.bordered)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(CalendarItem.Kind.allCases, id: \.self) { kind in
                            let on = model.filters.contains(kind)
                            Button {
                                if on { model.filters.remove(kind) } else { model.filters.insert(kind) }
                            } label: {
                                Text(kind.plural)
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 4)
                                    .foregroundStyle(on ? Color.white : Color.secondary)
                                    .background(on ? Self.color(kind) : Color.clear, in: Capsule())
                                    .overlay(Capsule().strokeBorder(on ? Color.clear : Color.secondary.opacity(0.5)))
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? .isSelected : [])
                            .accessibilityHint(on ? "Ocultar \(kind.plural.lowercased())" : "Mostrar \(kind.plural.lowercased())")
                        }
                    }
                }
                if canWrite {
                    HStack {
                        Button("＋ Cita") { openForm(.appointment) }
                        Button("＋ Cirugía") { openForm(.surgery) }
                    }
                    .buttonStyle(.borderedProminent)
                }
            }

            Picker("Turnos de", selection: $shifts.selectedGroup) {
                if shifts.groups.isEmpty {
                    Text(shifts.loadingGroups ? "Cargando grupos…" : "Sin grupos").tag("")
                }
                ForEach(shifts.groups) { Text($0.nombre).tag($0.slug) }
            }
            .disabled(shifts.groups.isEmpty)
            Text("Responsable de turno hoy: \(Text(model.onCallTodayText).bold().foregroundStyle(.primary))")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
    }

    func openForm(_ kind: EventKind) {
        form = EventFormRequest(row: EventRow(kind: kind, day: model.selectedDay, myId: myId), patient: nil)
    }

    static func color(_ kind: CalendarItem.Kind) -> Color {
        switch kind {
        case .appointment: Color(red: 0x02 / 255, green: 0x84 / 255, blue: 0xC7 / 255)
        case .surgery: Color(red: 0x93 / 255, green: 0x33 / 255, blue: 0xEA / 255)
        case .control: Color(red: 0xD9 / 255, green: 0x77 / 255, blue: 0x06 / 255)
        case .shift: Color(red: 0x05 / 255, green: 0x96 / 255, blue: 0x69 / 255)
        }
    }

    // MARK: Mes

    var gridSection: some View {
        let items = model.items(myId: myId, myName: sesion.usuario?.name)
        let shifts = model.visibleShifts(myId: myId)
        let columns = Array(repeating: GridItem(.flexible(), spacing: 2), count: 7)
        return Section {
            LazyVGrid(columns: columns, spacing: 2) {
                ForEach(CalendarDates.shortWeekdays, id: \.self) { d in
                    Text(d).font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                }
                ForEach(model.gridDays, id: \.self) { day in
                    dayCell(day, items: CalendarFiltering.cellItems(items, day: day),
                            onCall: !CalendarFiltering.shifts(shifts, on: day).isEmpty)
                }
            }
            .listRowInsets(EdgeInsets(top: 6, leading: 4, bottom: 6, trailing: 4))
        }
    }

    func dayCell(_ day: String, items: [CalendarItem], onCall: Bool) -> some View {
        let inMonth = day.hasPrefix(model.month)
        let selected = day == model.selectedDay
        let isToday = day == model.today
        return Button { model.selectedDay = day } label: {
            VStack(spacing: 2) {
                Text("\(Int(day.suffix(2)) ?? 0)")
                    .font(.caption.weight(isToday ? .bold : .regular))
                    .foregroundStyle(isToday ? Color.accentColor : (inMonth ? Color.primary : Color.secondary))
                if onCall {
                    Capsule().fill(Self.color(.shift)).frame(height: 3)
                }
                HStack(spacing: 2) {
                    ForEach(items.prefix(3)) { item in
                        Circle().fill(Self.color(item.kind)).frame(width: 6, height: 6)
                    }
                }
                .frame(height: 6)
                if items.count > 3 {
                    Text("+\(items.count - 3)").font(.system(size: 9)).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, minHeight: 46)
            .padding(.vertical, 2)
            .background(selected ? Color.accentColor.opacity(0.15) : Color.clear, in: RoundedRectangle(cornerRadius: 6))
            .opacity(inMonth ? 1 : 0.5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(CalendarDates.longDate(day)): \(items.count) eventos")
    }

    var agendaSection: some View {
        let items = model.items(myId: myId, myName: sesion.usuario?.name).filter { $0.day == model.selectedDay }
        let dayShifts = CalendarFiltering.shifts(model.visibleShifts(myId: myId), on: model.selectedDay)
        return Section {
            if model.loading && !model.loadedOnce {
                HStack { ProgressView(); Text("Cargando calendario…").foregroundStyle(.secondary) }
            } else {
                if model.filters.contains(.shift) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("De turno:").font(.subheadline.weight(.semibold))
                        if dayShifts.isEmpty {
                            Text("nadie asignado").foregroundStyle(.secondary)
                        }
                        ForEach(dayShifts) { shift in
                            HStack {
                                Text(shift.displayName).bold()
                                Spacer()
                                if canManageShifts {
                                    Button(role: .destructive) {
                                        Task { await model.removeShift(shift, api: sesion.api) }
                                    } label: { Image(systemName: "xmark.circle") }
                                    .buttonStyle(.borderless)
                                    .disabled(model.busy)
                                    .accessibilityLabel("Quitar a \(shift.displayName)")
                                    .accessibilityHint(model.busy ? "Espera a que termine el cambio anterior"
                                        : "Quitar a \(shift.displayName) de su turno (\(ShiftCalendar.shortDay(shift.startsOn))–\(ShiftCalendar.shortDay(shift.endsOn)))")
                                }
                            }
                        }
                        if canManageShifts {
                            Button("Asignar turno") {
                                let from = ShiftCalendar.monday(of: model.selectedDay)
                                assigning = ShiftAssignRequest(from: from, to: ShiftCalendar.addDays(from, 6))
                            }
                            .buttonStyle(.borderless)
                            .disabled(model.shifts.selectedGroup.isEmpty)
                            .accessibilityHint(model.shifts.selectedGroup.isEmpty ? "Elige primero el grupo" : "Asignar a alguien de turno")
                        }
                    }
                }
                if items.isEmpty {
                    Text(CalendarFiltering.emptyText(filters: model.filters, onlyMine: model.onlyMine))
                        .foregroundStyle(.secondary)
                }
                ForEach(items) { item in agendaRow(item) }
            }
        } header: {
            Text(CalendarDates.longDate(model.selectedDay))
        }
    }

    func agendaRow(_ item: CalendarItem) -> some View {
        let isControl = item.kind == .control
        let disabled = isControl && item.patientId == nil
        return Button {
            if isControl {
                section = .ficha
                Task { await opener.open(item.patientId, name: item.patient, api: sesion.api) }
            } else {
                detail = item.event
            }
        } label: {
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 2).fill(Self.color(item.kind)).frame(width: 4)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(item.timeText).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        Text(item.kind.singular)
                            .font(.caption2.bold())
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .background(Capsule().fill(Self.color(item.kind)))
                        if item.done { Text("✓ Realizada").font(.caption2).foregroundStyle(.green) }
                        if opener.opening == item.patientId && item.patientId != nil { ProgressView().controlSize(.mini) }
                    }
                    Text(item.patient ?? "Sin paciente").font(.body.weight(.semibold))
                    Text(item.reason.isEmpty ? "Sin motivo" : item.reason).font(.subheadline)
                    if !item.meta.isEmpty {
                        Text(item.meta).font(.caption).foregroundStyle(.secondary)
                    }
                    if disabled {
                        Text("El paciente ya no está disponible").font(.caption).foregroundStyle(.secondary)
                    }
                }
                .opacity(item.done ? 0.6 : 1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .accessibilityHint(isControl ? (disabled ? "El paciente ya no está disponible" : "Abrir la ficha del paciente") : "Ver el detalle")
    }

    // MARK: Turnos por semana (lo que era la sección Turnos, §32.3)

    @ViewBuilder
    var weeksSections: some View {
        let shifts = model.shifts
        if let error = shifts.error {
            Section {
                Text(error).foregroundStyle(.red)
                Button("Reintentar") { Task { await shifts.load(api: sesion.api) } }
            }
        } else if shifts.weeks.isEmpty {
            Section {
                HStack(spacing: 8) {
                    if shifts.loading || shifts.loadingGroups { ProgressView() }
                    Text(shifts.loadingGroups ? "Cargando grupos…"
                         : (shifts.groups.isEmpty ? "No hay grupos con turnos en esta organización" : "Cargando turnos…"))
                        .foregroundStyle(.secondary)
                }
            }
        } else {
            ForEach(shifts.weeks) { week in weekSection(week) }
        }
    }

    func weekSection(_ week: ShiftWeek) -> some View {
        let shifts = model.shifts
        return Section {
            if week.shifts.isEmpty {
                Text("Sin asignar").foregroundStyle(.secondary)
            }
            ForEach(week.shifts) { shift in
                HStack {
                    Text(shift.displayName)
                    if week.isPartial(shift) {
                        Text("(\(ShiftCalendar.shortDay(shift.startsOn))–\(ShiftCalendar.shortDay(shift.endsOn)))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if canManageShifts {
                        Button(role: .destructive) {
                            Task {
                                await shifts.remove(shift, api: sesion.api)
                                await model.load(api: sesion.api)
                            }
                        } label: { Image(systemName: "xmark.circle") }
                        .buttonStyle(.borderless)
                        .disabled(shifts.busy)
                        .accessibilityLabel("Quitar a \(shift.displayName)")
                    }
                }
            }
            if canManageShifts { assignRow(week) }
        } header: {
            HStack(spacing: 8) {
                Text(week.rangeText)
                if week.isCurrent {
                    Text("Esta semana")
                        .font(.caption2.bold())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Color.accentColor))
                }
            }
        }
    }

    func assignRow(_ week: ShiftWeek) -> some View {
        let shifts = model.shifts
        let free = shifts.freeMembers(week)
        let selected = Binding(
            get: { shifts.selection[week.start] ?? "" },
            set: { shifts.selection[week.start] = $0 }
        )
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Picker("Asignar", selection: selected) {
                    Text(free.isEmpty ? "Sin miembros libres" : "Elegir…").tag("")
                    ForEach(free) { Text(ShiftsModel.memberName($0)).tag($0.usuario) }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .disabled(shifts.busy || free.isEmpty)
                .accessibilityLabel("Asignar semana del \(week.rangeText)")
                Spacer()
                Button("Asignar") {
                    Task {
                        await shifts.assign(week, api: sesion.api)
                        await model.load(api: sesion.api)
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(shifts.assignBlockReason(week) != nil)
            }
            if let reason = shifts.assignBlockReason(week), shifts.busy || free.isEmpty {
                Text(reason).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    // MARK: Aviso

    @ViewBuilder
    var noticeBar: some View {
        let notice = mode == .weeks ? (model.shifts.notice ?? model.notice) : model.notice
        let isError = mode == .weeks && model.shifts.notice != nil ? model.shifts.noticeIsError : model.noticeIsError
        if let notice {
            Text(notice)
                .font(.footnote)
                .foregroundStyle(isError ? .red : .green)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal)
                .padding(.vertical, 10)
                .background(.bar)
        }
    }
}

/// Detalle de una cita o cirugía: Abrir paciente y, con `calendar:write`, Reprogramar,
/// Marcar realizada y Cancelar (con motivo).
private struct EventDetailSheet: View {
    let event: CalendarEvent
    let patient: String?
    let canWrite: Bool
    let model: CalendarModel
    let onOpenPatient: (String) -> Void
    let onReschedule: () -> Void

    @Environment(Sesion.self) private var sesion
    @Environment(\.dismiss) private var dismiss
    @State private var cancelling = false
    @State private var cancelReason = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Cuándo", value: whenText)
                    LabeledContent("Paciente", value: patient ?? "Sin paciente")
                    LabeledContent("Médicos", value: event.participantNames.isEmpty ? "Sin médicos" : event.participantNames)
                    if let notes = event.notes, !notes.isEmpty { LabeledContent("Notas", value: notes) }
                    LabeledContent("Estado", value: event.isDone ? "Realizada" : "Agendada")
                    if let by = event.createdByName { LabeledContent("Agendó", value: by) }
                } header: {
                    Text("\(EventKind(rawValue: event.kind)?.label ?? "Evento") · \(event.title)")
                }
                Section {
                    Button("Abrir paciente") { if let id = event.entityId { onOpenPatient(id) } }
                        .disabled(event.entityId == nil)
                        .accessibilityHint(event.entityId == nil ? "Este evento no tiene paciente" : "Abrir la ficha del paciente")
                    if canWrite {
                        Button("Reprogramar", action: onReschedule)
                            .disabled(model.busy)
                        Button(event.isDone ? "Volver a agendada" : "Marcar realizada") {
                            Task {
                                error = await model.toggleDone(event, api: sesion.api)
                                if error == nil { dismiss() }
                            }
                        }
                        .disabled(model.busy)
                        if cancelling {
                            TextField("Motivo de la cancelación (opcional)", text: $cancelReason)
                            Button(model.busy ? "Cancelando…" : "Confirmar cancelación", role: .destructive) {
                                Task {
                                    error = await model.cancel(event, reason: cancelReason, api: sesion.api)
                                    if error == nil { dismiss() }
                                }
                            }
                            .disabled(model.busy)
                            Button("Volver") { cancelling = false }
                                .disabled(model.busy)
                        } else {
                            Button("Cancelar", role: .destructive) { cancelling = true }
                                .disabled(model.busy)
                        }
                    }
                }
                if let error {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Detalle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
    }

    private var whenText: String {
        guard let day = CalendarDates.day(iso: event.startsAt) else { return event.startsAt }
        return "\(CalendarDates.longDate(day)), \(CalendarDates.time(iso: event.startsAt))–\(CalendarDates.time(iso: event.endsAt))"
    }
}

/// Asignar un turno desde el mes: por defecto la semana (lunes a domingo) del día elegido.
private struct ShiftAssignSheet: View {
    let request: ShiftAssignRequest
    let model: CalendarModel

    @Environment(Sesion.self) private var sesion
    @Environment(\.dismiss) private var dismiss
    @State private var userId = ""
    @State private var from = Date.now
    @State private var to = Date.now
    @State private var error: String?

    var body: some View {
        let members = model.shifts.members
        NavigationStack {
            Form {
                Picker("Quién", selection: $userId) {
                    Text(members.isEmpty ? "Sin miembros" : "Elegir…").tag("")
                    ForEach(members) { Text(ShiftsModel.memberName($0)).tag($0.usuario) }
                }
                .disabled(members.isEmpty)
                DatePicker("Desde", selection: $from, displayedComponents: .date)
                DatePicker("Hasta", selection: $to, displayedComponents: .date)
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("Asignar turno")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.busy ? "Guardando…" : "Asignar") {
                        Task {
                            error = await model.assignShift(
                                userId: userId, from: CalendarDates.day(from), to: CalendarDates.day(to), api: sesion.api
                            )
                            if error == nil { dismiss() }
                        }
                    }
                    .disabled(model.busy)
                }
            }
            .onAppear {
                from = CalendarDates.date(day: request.from) ?? .now
                to = CalendarDates.date(day: request.to) ?? .now
            }
        }
    }
}
