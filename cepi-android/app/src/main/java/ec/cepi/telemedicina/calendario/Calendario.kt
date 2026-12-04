package ec.cepi.telemedicina.calendario

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CalendarEvent
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.Registro
import ec.cepi.telemedicina.api.Shift
import ec.cepi.telemedicina.api.Usuario
import ec.cepi.telemedicina.turnos.ShiftCalendar
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate

/** Los colores de cada tipo, los mismos de la web. */
val CalendarType.color: Color
    get() = when (this) {
        CalendarType.Appointment -> Color(0xFF0284C7)
        CalendarType.Surgery -> Color(0xFF9333EA)
        CalendarType.FollowUp -> Color(0xFFD97706)
        CalendarType.Shift -> Color(0xFF059669)
    }

private val SuccessGreen = Color(0xFF15803D)

/** Pedido de abrir el calendario en un día (desde Evolución). */
data class CalendarDayRequest(val day: LocalDate, val nonce: Long = System.nanoTime())

/**
 * Calendario (PAPER §40): mes con la agenda del día, filtros por tipo y «Solo míos», «＋ Cita» y
 * «＋ Cirugía» con el formulario común, el detalle con sus acciones y los turnos (selector «Turnos
 * de», responsable de hoy, asignar y quitar, vista «Turnos por semana»). Reemplaza a Controles y
 * absorbe a Turnos. Lo que el rol nunca podrá hacer no se muestra (excepción de permisos).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Calendario(
    model: CalendarModel,
    api: CepiApi,
    user: Usuario?,
    organization: String?,
    padding: PaddingValues,
    dayRequest: CalendarDayRequest? = null,
    onDayRequestHandled: () -> Unit = {},
    onOpenPatient: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val canWrite = user?.puede(CalendarEvents.WRITE_PERMISSION) == true
    val canShifts = user?.puede(ShiftCalendar.EDIT_PERMISSION) == true
    var detail by remember { mutableStateOf<CalendarEvent?>(null) }
    var form by remember { mutableStateOf<EventForm?>(null) }
    var assigning by remember { mutableStateOf<ShiftAssign?>(null) }

    LaunchedEffect(organization) { model.start(canShifts) }
    LaunchedEffect(dayRequest) {
        dayRequest?.let {
            model.goTo(it.day)
            onDayRequestHandled()
        }
    }

    fun openForm(kind: EventKind) {
        form = EventForm(CalendarEvents.newRow(kind, model.selectedDay, user?.id), null)
        scope.launch { model.loadOrgMembers() }
    }

    val allItems = items(model, user)
    LazyColumn(
        Modifier
            .padding(padding)
            .fillMaxSize(),
        contentPadding = PaddingValues(bottom = 24.dp),
    ) {
        item(key = "head") {
            Header(model, canWrite, onNew = ::openForm) { slug -> scope.launch { model.selectGroup(slug) } }
        }
        item(key = "msgs") {
            Column(Modifier.padding(horizontal = 16.dp)) {
                model.errors.forEach { e ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(e, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                        TextButton(onClick = { scope.launch { model.load() } }) { Text("Reintentar") }
                    }
                }
                model.notice?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (model.noticeIsError) MaterialTheme.colorScheme.error else SuccessGreen,
                        modifier = Modifier.padding(vertical = 4.dp),
                    )
                }
            }
        }
        if (model.view == CalendarModel.View.Month) {
            item(key = "grid") { MonthGrid(model, allItems, user?.id) }
            item(key = "agenda-title") {
                Text(
                    CalendarBoard.longDate(model.selectedDay).replaceFirstChar { it.uppercase() },
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp),
                )
            }
            if (model.loading && !model.loadedOnce) {
                item(key = "loading") { Status("Cargando calendario…") }
            } else {
                if (CalendarType.Shift in model.filters) {
                    item(key = "day-shifts") {
                        DayShifts(model, user?.id, canShifts, onRemove = { scope.launch { model.removeShift(it) } }) {
                            val monday = CalendarBoard.mondayOf(model.selectedDay)
                            assigning = ShiftAssign(null, monday, monday.plusDays(6), null)
                        }
                    }
                }
                val agenda = CalendarBoard.agenda(allItems, model.selectedDay)
                if (agenda.isEmpty()) {
                    item(key = "empty") { Status(CalendarBoard.emptyText(model.filters, model.onlyMine)) }
                } else {
                    items(agenda, key = { it.key }) { item ->
                        AgendaRow(item) {
                            if (item.type == CalendarType.FollowUp) item.patientId?.let(onOpenPatient) else detail = item.event
                        }
                    }
                }
            }
        } else {
            val weeks = CalendarBoard.shiftWeeks(model.weeksFrom, model.today, model.shifts)
            if (model.loading && model.shifts.isEmpty()) item(key = "loading-w") { Status("Cargando turnos…") }
            items(weeks, key = { it.start.toString() }) { week ->
                WeekCard(week, model, canShifts, onAssign = { id -> scope.launch { model.assignWeek(week, id) } }) {
                    scope.launch { model.removeShift(it) }
                }
            }
        }
    }

    detail?.let { e ->
        EventDetail(
            event = e,
            model = model,
            canWrite = canWrite,
            onOpenPatient = { id ->
                detail = null
                onOpenPatient(id)
            },
            onReschedule = {
                form = EventForm(CalendarEvents.rowFromEvent(e), e.entityId?.let { PickedPatient(it, model.patientName(e) ?: "Paciente") })
                detail = null
                scope.launch { model.loadOrgMembers() }
            },
            onClose = { detail = null },
        )
    }
    form?.let { f ->
        EventFormDialog(
            form = f,
            api = api,
            model = model,
            onChange = { form = it },
            onClose = { form = null },
        )
    }
    assigning?.let { a ->
        AssignShiftDialog(a, model, onChange = { assigning = it }, onClose = { assigning = null })
    }
}

private fun items(model: CalendarModel, user: Usuario?): List<AgendaItem> =
    CalendarBoard.items(model.events, model.followUps, model.filters, model.onlyMine, user?.id, user?.name, model::patientName)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Header(model: CalendarModel, canWrite: Boolean, onNew: (EventKind) -> Unit, onGroup: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val month = model.view == CalendarModel.View.Month
    Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { scope.launch { model.move(-1) } }) {
                Text("‹", fontSize = 22.sp, modifier = Modifier.semantics { contentDescription = if (month) "Mes anterior" else "Las 8 semanas anteriores" })
            }
            Text(
                if (month) CalendarBoard.monthTitle(model.month) else CalendarBoard.weeksTitle(model.weeksFrom),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = { scope.launch { model.move(1) } }) {
                Text("›", fontSize = 22.sp, modifier = Modifier.semantics { contentDescription = if (month) "Mes siguiente" else "Las 8 semanas siguientes" })
            }
            TextButton(
                onClick = { scope.launch { model.goToday() } },
                enabled = !model.atToday,
                modifier = Modifier.semantics { contentDescription = if (model.atToday) "Ya estás en hoy" else "Ir a hoy" },
            ) { Text("Hoy") }
            IconButton(onClick = { scope.launch { model.load() } }, enabled = !model.loading) {
                if (model.loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("↻", fontSize = 18.sp)
            }
        }
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            SegmentedButton(
                selected = month,
                onClick = { scope.launch { model.setView(CalendarModel.View.Month) } },
                shape = SegmentedButtonDefaults.itemShape(0, 2),
            ) { Text("Mes") }
            SegmentedButton(
                selected = !month,
                onClick = { scope.launch { model.setView(CalendarModel.View.Shifts) } },
                shape = SegmentedButtonDefaults.itemShape(1, 2),
            ) { Text("Turnos por semana") }
        }
        if (month) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(0.dp)) {
                CalendarType.entries.forEach { t ->
                    val on = t in model.filters
                    FilterChip(
                        selected = on,
                        onClick = { model.filters = if (on) model.filters - t else model.filters + t },
                        label = { Text(t.plural) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = t.color,
                            selectedLabelColor = Color.White,
                        ),
                        modifier = Modifier.semantics {
                            contentDescription = if (on) "Ocultar ${t.plural.lowercase()}" else "Mostrar ${t.plural.lowercase()}"
                        },
                    )
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.clickable { model.onlyMine = !model.onlyMine },
                ) {
                    Checkbox(checked = model.onlyMine, onCheckedChange = { model.onlyMine = it })
                    Text("Solo míos", style = MaterialTheme.typography.bodyMedium)
                }
            }
            // Sin `calendar:write` no se agenda nunca: no se muestran (excepción de permisos).
            if (canWrite) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onNew(EventKind.Appointment) }) { Text("＋ Cita") }
                    Button(onClick = { onNew(EventKind.Surgery) }) { Text("＋ Cirugía") }
                }
            }
        }
        GroupPicker(model, onGroup)
        Text(
            "Responsable de turno hoy: " + CalendarBoard.onCallText(model.today, model.todayShifts),
            style = MaterialTheme.typography.bodyMedium,
        )
    }
    HorizontalDivider()
}

@Composable
private fun GroupPicker(model: CalendarModel, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val current = model.groups.firstOrNull { it.slug == model.group }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Turnos de", style = MaterialTheme.typography.bodyMedium)
        Box {
            OutlinedButton(onClick = { open = true }, enabled = model.groups.isNotEmpty()) {
                Text(
                    current?.nombre ?: if (model.loadingGroups) "Cargando grupos…" else "Sin grupos",
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Icon(Icons.Filled.ArrowDropDown, contentDescription = "Grupo de los turnos")
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                model.groups.forEach { g ->
                    DropdownMenuItem(text = { Text(g.nombre) }, onClick = {
                        open = false
                        onSelect(g.slug)
                    })
                }
            }
        }
    }
    if (model.groups.isEmpty() && !model.loadingGroups) {
        Text("No hay grupos con turnos", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun MonthGrid(model: CalendarModel, monthItems: List<AgendaItem>, myId: String?) {
    val visibleShifts = CalendarBoard.visibleShifts(model.shifts, model.filters, model.onlyMine, myId)
    val today = model.today
    Column(Modifier.padding(horizontal = 6.dp, vertical = 4.dp)) {
        Row {
            CalendarBoard.WEEKDAYS_SHORT.forEach {
                Text(
                    it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .weight(1f)
                        .padding(2.dp),
                )
            }
        }
        val cells = CalendarBoard.cells(model.month, monthItems, visibleShifts)
        cells.chunked(7).forEach { week ->
            Row(Modifier.height(IntrinsicSize.Min)) {
                week.forEach { c -> DayCellView(c, c.date == today, c.date == model.selectedDay, Modifier.weight(1f)) { model.selectDay(c.date) } }
            }
        }
    }
}

@Composable
private fun DayCellView(c: DayCell, today: Boolean, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val accent = MaterialTheme.colorScheme.primary
    Column(
        modifier
            .fillMaxHeight()
            .heightIn(min = 64.dp)
            .padding(1.dp)
            .border(
                if (selected) 2.dp else 0.5.dp,
                if (selected) accent else MaterialTheme.colorScheme.outlineVariant,
                RoundedCornerShape(4.dp),
            )
            .background(if (today) accent.copy(alpha = 0.10f) else Color.Transparent, RoundedCornerShape(4.dp))
            .alpha(if (c.inMonth) 1f else 0.45f)
            .clickable(onClick = onClick)
            .padding(2.dp)
            .semantics { contentDescription = "${CalendarBoard.longDate(c.date)}: ${c.items.size} eventos" },
    ) {
        Text(
            "${c.date.dayOfMonth}",
            style = MaterialTheme.typography.labelSmall,
            fontWeight = if (today) FontWeight.Bold else FontWeight.Normal,
            color = if (today) accent else MaterialTheme.colorScheme.onSurface,
        )
        if (c.shifts.isNotEmpty()) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(CalendarType.Shift.color, RoundedCornerShape(2.dp)),
            )
        }
        c.items.take(3).forEach { it ->
            Text(
                it.short,
                fontSize = 9.sp,
                lineHeight = 10.sp,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Clip,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 1.dp)
                    .background(it.type.color, RoundedCornerShape(2.dp))
                    .padding(horizontal = 2.dp),
            )
        }
        if (c.items.size > 3) {
            Text("+${c.items.size - 3}", fontSize = 9.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DayShifts(model: CalendarModel, myId: String?, canShifts: Boolean, onRemove: (Shift) -> Unit, onAssign: () -> Unit) {
    val dayShifts = CalendarBoard.shiftsOn(model.selectedDay, CalendarBoard.visibleShifts(model.shifts, model.filters, model.onlyMine, myId))
    Surface(
        color = CalendarType.Shift.color.copy(alpha = 0.08f),
        shape = RoundedCornerShape(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp),
    ) {
        Column(Modifier.padding(8.dp)) {
            FlowRow(verticalArrangement = Arrangement.Center, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("De turno:", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.align(Alignment.CenterVertically))
                if (dayShifts.isEmpty()) {
                    Text("nadie asignado", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.align(Alignment.CenterVertically))
                }
                dayShifts.forEach { t ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(t.displayName, fontWeight = FontWeight.Bold)
                        if (canShifts) RemoveShiftButton(t, model.busyShift, "de su turno (${ShiftCalendar.shortDay(t.startDate)}–${ShiftCalendar.shortDay(t.endDate)})", onRemove)
                    }
                }
            }
            if (canShifts) {
                TextButton(onClick = onAssign, enabled = model.group != null) { Text("Asignar turno") }
                if (model.group == null) Text("Elige primero el grupo", style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
private fun RemoveShiftButton(t: Shift, busy: Boolean, what: String, onRemove: (Shift) -> Unit) {
    val reason = ShiftCalendar.removeDisabledReason(busy)
    IconButton(onClick = { onRemove(t) }, enabled = reason == null, modifier = Modifier.size(32.dp)) {
        Icon(
            Icons.Filled.Close,
            contentDescription = reason ?: "Quitar a ${t.displayName} $what",
            tint = if (reason == null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline,
            modifier = Modifier.size(16.dp),
        )
    }
}

@Composable
private fun AgendaRow(item: AgendaItem, onClick: () -> Unit) {
    val enabled = item.type != CalendarType.FollowUp || item.patientId != null
    OutlinedCard(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 3.dp)
            .alpha(if (item.done) 0.65f else 1f)
            .semantics {
                contentDescription = when {
                    item.type != CalendarType.FollowUp -> "Ver el detalle"
                    item.patientId != null -> "Abrir la ficha del paciente"
                    else -> "El paciente ya no está disponible"
                }
            },
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(
                Modifier
                    .width(4.dp)
                    .fillMaxHeight()
                    .background(item.type.color),
            )
            Text(
                item.hour,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .width(86.dp)
                    .padding(8.dp),
            )
            Column(Modifier.padding(vertical = 8.dp, horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Badge(item.type.singular, item.type.color)
                    if (item.done) Text("✓ Realizada", style = MaterialTheme.typography.labelSmall, color = SuccessGreen)
                }
                Text(item.patient ?: "Sin paciente", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                Text(item.reason.ifBlank { "Sin motivo" }, style = MaterialTheme.typography.bodySmall)
                if (item.meta.isNotEmpty()) {
                    Text(item.meta, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (!enabled) Text("El paciente ya no está disponible", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Badge(text: String, color: Color) {
    Text(
        text,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.SemiBold,
        color = Color.White,
        modifier = Modifier
            .background(color, RoundedCornerShape(50))
            .padding(horizontal = 8.dp, vertical = 1.dp),
    )
}

@Composable
private fun Status(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
}

@Composable
private fun WeekCard(week: ShiftWeekRow, model: CalendarModel, canShifts: Boolean, onAssign: (String) -> Unit, onRemove: (Shift) -> Unit) {
    val accent = MaterialTheme.colorScheme.primary
    var chosen by remember(week.start) { mutableStateOf<String?>(null) }
    OutlinedCard(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp),
        border = if (week.current) BorderStroke(2.dp, accent) else CardDefaults.outlinedCardBorder(),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${ShiftCalendar.shortDay(week.start)} – ${ShiftCalendar.shortDay(week.end)}", fontWeight = FontWeight.SemiBold)
                if (week.current) {
                    Spacer(Modifier.width(8.dp))
                    Badge("Esta semana", accent)
                }
            }
            if (week.shifts.isEmpty()) Text("Sin asignar", color = MaterialTheme.colorScheme.onSurfaceVariant)
            week.shifts.forEach { t ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(t.displayName)
                    if (t.startDate.isAfter(week.start) || t.endDate.isBefore(week.end)) {
                        Text(" " + ShiftCalendar.partialLabel(t), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (canShifts) RemoveShiftButton(t, model.busyShift, "de este turno", onRemove)
                }
            }
            if (canShifts) {
                val taken = week.shifts.map { it.userId }.toSet()
                val free = model.groupMembers.filter { it.id !in taken }
                val pick = chosen?.takeIf { id -> free.any { it.id == id } }
                val pickerReason = when {
                    model.busyShift -> "Espera a que termine el cambio anterior"
                    free.isEmpty() -> if (model.groupMembers.isEmpty()) "El grupo no tiene miembros" else "Todos los miembros del grupo ya están en esta semana"
                    else -> null
                }
                val assignReason = pickerReason ?: if (pick == null) "Elige a quién asignar" else null
                var open by remember { mutableStateOf(false) }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.weight(1f)) {
                        OutlinedButton(onClick = { open = true }, enabled = pickerReason == null, modifier = Modifier.fillMaxWidth()) {
                            Text(
                                free.firstOrNull { it.id == pick }?.name ?: if (free.isEmpty()) "Sin miembros libres" else "Elegir…",
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Icon(Icons.Filled.ArrowDropDown, contentDescription = "Asignar semana del ${ShiftCalendar.shortDay(week.start)}")
                        }
                        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                            free.forEach { m ->
                                DropdownMenuItem(text = { Text(m.name) }, onClick = {
                                    open = false
                                    chosen = m.id
                                })
                            }
                        }
                    }
                    Button(onClick = { pick?.let(onAssign); chosen = null }, enabled = assignReason == null) { Text("Asignar") }
                }
                assignReason?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
    }
}

// ── diálogos ──

data class ShiftAssign(val userId: String?, val from: LocalDate?, val to: LocalDate?, val error: String?)

@Composable
private fun AssignShiftDialog(a: ShiftAssign, model: CalendarModel, onChange: (ShiftAssign) -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Asignar turno · ${model.groupName}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val members = model.groupMembers
                val idx = members.indexOfFirst { it.id == a.userId }
                Picker(
                    label = "Quién",
                    value = members.getOrNull(idx)?.name ?: if (members.isEmpty()) "Sin miembros" else "Elegir…",
                    options = members.map { it.name },
                    enabled = members.isNotEmpty(),
                    reason = if (members.isEmpty()) "El grupo no tiene miembros" else null,
                ) { i -> onChange(a.copy(userId = members[i].id)) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DateField("Desde", a.from, true, Modifier.weight(1f)) { onChange(a.copy(from = it)) }
                    DateField("Hasta", a.to, true, Modifier.weight(1f)) { onChange(a.copy(to = it)) }
                }
                a.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !model.busyShift,
                onClick = {
                    val err = CalendarBoard.assignError(a.userId, a.from, a.to)
                    if (err != null) {
                        onChange(a.copy(error = err))
                        return@TextButton
                    }
                    scope.launch {
                        if (model.assign(a.userId!!, a.from!!, a.to!!)) onClose() else onChange(a.copy(error = model.notice))
                    }
                },
            ) { Text(if (model.busyShift) "Guardando…" else "Asignar") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancelar") } },
    )
}

@Composable
private fun EventDetail(
    event: CalendarEvent,
    model: CalendarModel,
    canWrite: Boolean,
    onOpenPatient: (String) -> Unit,
    onReschedule: () -> Unit,
    onClose: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var cancelling by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val type = CalendarType.of(event.kind)
    val day = CalendarEvents.localDay(event)

    fun run(action: suspend () -> String?) {
        busy = true
        error = null
        scope.launch {
            val e = action()
            busy = false
            if (e == null) onClose() else error = e
        }
    }

    AlertDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false),
        modifier = Modifier.padding(16.dp),
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Badge(type.singular, type.color)
                Text(event.title, style = MaterialTheme.typography.titleMedium)
            }
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                DetailLine("Cuándo", "${day?.let(CalendarBoard::longDate).orEmpty()}, ${CalendarEvents.localTime(event.startsAt)}–${CalendarEvents.localTime(event.endsAt)}")
                DetailLine("Paciente", model.patientName(event) ?: "Sin paciente")
                DetailLine("Médicos", CalendarEvents.participantNames(event).ifEmpty { "Sin médicos" })
                event.notes?.takeIf { it.isNotBlank() }?.let { DetailLine("Notas", it) }
                DetailLine("Estado", if (event.done) "Realizada" else "Agendada")
                event.createdByName?.let { DetailLine("Agendó", it) }
                if (cancelling) {
                    OutlinedTextField(
                        value = reason,
                        onValueChange = { reason = it.take(300) },
                        label = { Text("Motivo de la cancelación (opcional)") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { cancelling = false }, enabled = !busy) { Text("Volver") }
                        Button(onClick = { run { model.cancel(event, reason) } }, enabled = !busy) {
                            Text(if (busy) "Cancelando…" else "Confirmar cancelación")
                        }
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        OutlinedButton(onClick = { event.entityId?.let(onOpenPatient) }, enabled = event.entityId != null, modifier = Modifier.fillMaxWidth()) {
                            Text("Abrir paciente")
                        }
                        if (event.entityId == null) Text("Este evento no tiene paciente", style = MaterialTheme.typography.labelSmall)
                        // Sin `calendar:write` no se editan nunca: no se muestran (permisos).
                        if (canWrite) {
                            OutlinedButton(onClick = onReschedule, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Reprogramar") }
                            OutlinedButton(onClick = { run { model.toggleDone(event) } }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                                Text(if (event.done) "Volver a agendada" else "Marcar realizada")
                            }
                            OutlinedButton(onClick = { cancelling = true }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                                Text("Cancelar", color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("Cerrar") } },
    )
}

@Composable
private fun DetailLine(label: String, value: String) {
    Column {
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

data class PickedPatient(val id: String, val name: String)

/** El formulario abierto: la fila y el paciente elegido. */
data class EventForm(val row: EventRow, val patient: PickedPatient?, val errors: List<String> = emptyList())

@Composable
private fun EventFormDialog(form: EventForm, api: CepiApi, model: CalendarModel, onChange: (EventForm) -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var saving by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = false),
        modifier = Modifier.padding(12.dp),
        title = {
            Text("${if (form.row.id != null) "Reprogramar" else "Agendar"} ${if (form.row.kind == EventKind.Surgery) "cirugía" else "cita"}")
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                PatientPicker(form.patient, api) { onChange(form.copy(patient = it)) }
                EventFields(
                    row = form.row,
                    onChange = { onChange(form.copy(row = it)) },
                    members = model.orgMembers,
                    membersLoading = model.loadingMembers,
                    membersError = model.membersError,
                    kindLocked = form.row.id != null,
                    enabled = !saving,
                )
                form.errors.forEach { Text("• $it", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            Button(
                enabled = !saving,
                onClick = {
                    val errs = (if (form.patient == null) listOf("Elige el paciente.") else emptyList()) + CalendarEvents.validate(form.row)
                    if (errs.isNotEmpty()) {
                        onChange(form.copy(errors = errs))
                        return@Button
                    }
                    saving = true
                    scope.launch {
                        val e = model.save(form.row, form.patient!!.id)
                        saving = false
                        if (e == null) onClose() else onChange(form.copy(errors = listOf(e)))
                    }
                },
            ) { Text(if (saving) "Guardando…" else "Guardar") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancelar") } },
    )
}

/** Paciente con buscador (nombre o cédula), como el del formulario de la web. */
@Composable
private fun PatientPicker(picked: PickedPatient?, api: CepiApi, onPick: (PickedPatient?) -> Unit) {
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf(emptyList<Registro>()) }
    var searching by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Paciente", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        if (picked != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(picked.name, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextButton(onClick = { onPick(null) }) { Text("Cambiar") }
            }
            return@Column
        }
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            placeholder = { Text("Nombre o cédula") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        LaunchedEffect(query) {
            val t = query.trim()
            if (t.length < 2) {
                results = emptyList()
                searching = false
                return@LaunchedEffect
            }
            delay(300)
            searching = true
            error = null
            try {
                results = api.buscar(CepiApi.DEFINICION_PACIENTE, t, 0, 8)
            } catch (e: ApiError) {
                error = "No se pudo buscar: ${e.mensaje}"
                results = emptyList()
            } finally {
                searching = false
            }
        }
        when {
            searching -> Text("Buscando…", style = MaterialTheme.typography.bodySmall)
            error != null -> Text(error!!, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            query.trim().length >= 2 && results.isEmpty() -> Text("Ningún paciente con «${query.trim()}»", style = MaterialTheme.typography.bodySmall)
        }
        results.forEach { p ->
            val name = listOfNotNull(p["nombre"], p["apellidos"]).joinToString(" ").trim().ifEmpty { p.title ?: "(sin nombre)" }
            Text(
                name + (p["cedula"]?.let { " · $it" } ?: ""),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        onPick(PickedPatient(p.id, name))
                        query = ""
                        results = emptyList()
                    }
                    .padding(vertical = 8.dp, horizontal = 4.dp),
            )
        }
    }
}
