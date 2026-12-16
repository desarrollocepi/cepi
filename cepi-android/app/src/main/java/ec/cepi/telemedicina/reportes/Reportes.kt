package ec.cepi.telemedicina.reportes

import androidx.compose.ui.semantics.contentDescription

import androidx.compose.ui.semantics.semantics

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.PatientReportRow
import ec.cepi.telemedicina.api.ReportRow
import ec.cepi.telemedicina.ficha.DualDiagnosis
import ec.cepi.telemedicina.api.Usuario
import ec.cepi.telemedicina.calendario.DateField
import ec.cepi.telemedicina.calendario.Picker
import kotlinx.coroutines.launch
import java.time.LocalDate

/**
 * Reportes (PAPER §41): consultas filtradas por fecha, diagnóstico, paciente, médico y datos
 * demográficos, agrupadas en gráficos; y el listado de pacientes (§41.4). Espejo de
 * `Reportes.vue`. «Exportar CSV» comparte el archivo con la hoja del sistema. El permiso lo
 * decide el servidor: un 403 se muestra con su motivo.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Reportes(model: ReportsModel, user: Usuario?, organization: String?, padding: PaddingValues, onOpenPatient: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val hasDrpro = user?.activeOrganization?.features?.contains("drpro") == true
    var filtersOpen by rememberSaveable { mutableStateOf(true) }
    var lastOrg by rememberSaveable { mutableStateOf(organization) }

    LaunchedEffect(organization) {
        if (organization != lastOrg) {
            lastOrg = organization
            model.reset()
        }
        model.start(hasDrpro)
    }
    val listState = rememberLazyListState()
    fun search() = scope.launch { model.search(hasDrpro) }
    fun truncatedNow() = if (model.patientsTab) model.list?.truncated == true else model.result?.truncated == true

    // Buscar a mano lleva al resultado: en el teléfono queda varias pantallas debajo de los
    // filtros (obs. del Dr. Palacios, 2026-12-15). La carga inicial no mueve la pantalla.
    fun searchAndReveal() = scope.launch {
        model.search(hasDrpro)
        if (model.error == null) listState.animateScrollToItem(ReportQuery.resultIndex(false, truncatedNow()))
    }
    val stamp = LocalDate.now().toString()

    Column(
        Modifier
            .padding(padding)
            .fillMaxSize(),
    ) {
    LazyColumn(
        Modifier
            .weight(1f)
            .fillMaxWidth(),
        state = listState,
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item(key = "tabs") {
            SingleChoiceSegmentedButtonRow(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp),
            ) {
                SegmentedButton(
                    selected = !model.patientsTab,
                    onClick = { scope.launch { model.setTab(false, hasDrpro) } },
                    shape = SegmentedButtonDefaults.itemShape(0, 2),
                ) { Text("Gráficos") }
                SegmentedButton(
                    selected = model.patientsTab,
                    onClick = { scope.launch { model.setTab(true, hasDrpro) } },
                    shape = SegmentedButtonDefaults.itemShape(1, 2),
                ) { Text("Listado de pacientes") }
            }
        }
        item(key = "filters") {
            OutlinedCard(Modifier.fillMaxWidth()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { filtersOpen = !filtersOpen }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Text("Filtros", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    Text(if (filtersOpen) "Ocultar ▲" else "Mostrar ▼", style = MaterialTheme.typography.labelMedium)
                }
                if (filtersOpen) Filters(model, hasDrpro)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(12.dp),
                ) {
                    OutlinedButton(onClick = { model.clear() }, enabled = !model.loading) { Text("Limpiar filtros") }
                }
            }
        }
        model.error?.let { e ->
            item(key = "error") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(e, color = MaterialTheme.colorScheme.error, modifier = Modifier.weight(1f))
                    TextButton(onClick = { search() }) { Text("Reintentar") }
                }
            }
        }
        val truncated = if (model.patientsTab) model.list?.truncated == true else model.result?.truncated == true
        if (truncated) {
            val scanned = if (model.patientsTab) model.list?.scanned ?: 0 else model.result?.scanned ?: 0
            item(key = "trunc") {
                Surface(color = Color(0xFFFFFBEB), contentColor = Color(0xFF92400E)) {
                    Text(
                        "Hay más consultas de las que entran en un reporte: se usaron las ${ReportQuery.fmt(scanned)} más recientes. Acota el rango de fechas para verlas todas.",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(8.dp),
                    )
                }
            }
        }

        if (!model.patientsTab) {
            val r = model.result
            when {
                r == null && model.loading -> item(key = "loading") { Status("Cargando reporte…") }
                r != null -> {
                    item(key = "kpis") {
                        Kpis(listOf(r.total to "consultas", r.patients to "pacientes únicos"))
                        TextButton(
                            onClick = { scope.launch { listState.animateScrollToItem(ReportQuery.rowsIndex(model.error != null, r.truncated)) } },
                            enabled = r.rows.isNotEmpty(),
                            modifier = Modifier.testTag("reportes.ir-consultas"),
                        ) { Text("Ver las consultas ↓") }
                        if (r.rows.isEmpty()) Text("Ninguna consulta coincide con los filtros", style = MaterialTheme.typography.labelSmall)
                        // PAPER §43.6: asertividad del primario, siempre a la vista.
                        Text(
                            DualDiagnosis.concordanceText(r.concordance),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .padding(top = 4.dp)
                                .semantics { contentDescription = DualDiagnosis.concordanceText(r.concordance) + ". " + DualDiagnosis.CONCORDANCE_HELP },
                        )
                    }
                    if (r.total == 0) {
                        item(key = "empty") { Status("Ninguna consulta coincide con los filtros.") }
                    } else {
                        item(key = "chart") {
                            Column(Modifier.alpha(if (model.loading) 0.55f else 1f)) {
                                ReportChart(
                                    groups = r.groups,
                                    series = r.series,
                                    unit = r.unit,
                                    columns = r.groupBy == Dimension.Month.key,
                                    title = ReportQuery.chartTitle(r.unit, r.groupBy, r.thenBy),
                                    groupLabel = Dimension.label(r.groupBy),
                                )
                            }
                        }
                        item(key = "csv") {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = {
                                    val name = "reporte-${r.groupBy}${r.thenBy?.let { "-$it" } ?: ""}-$stamp.csv"
                                    CsvShare.share(context, name, ReportQuery.groupsCsv(r.groups, r.series, Dimension.label(r.groupBy)))
                                }) { Text("⬇ Exportar CSV del agrupado") }
                                OutlinedButton(onClick = {
                                    CsvShare.share(context, "reporte-consultas-$stamp.csv", ReportQuery.rowsCsv(r.rows))
                                }) { Text("⬇ Exportar CSV de las consultas") }
                            }
                        }
                        item(key = "rows-title") {
                            Text(
                                "Consultas" + if (r.rowsTotal > r.rows.size) {
                                    " (las ${r.rows.size} más recientes de ${ReportQuery.fmt(r.rowsTotal)}; el CSV lleva las mismas)"
                                } else {
                                    ""
                                },
                                style = MaterialTheme.typography.titleSmall,
                            )
                        }
                        items(r.rows, key = { it.episodeId }) { row -> CaseRow(row, onOpenPatient) }
                    }
                }
            }
        } else {
            val l = model.list
            when {
                l == null && model.loading -> item(key = "loading-l") { Status("Cargando listado…") }
                l != null -> {
                    val sorted = model.sortedPatients
                    item(key = "kpis-l") { Kpis(listOf(l.data.size to "pacientes", l.total to "consultas")) }
                    item(key = "bar-l") {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Picker(
                                label = "Ordenar por",
                                value = model.sort.label,
                                options = PatientSort.entries.map { it.label },
                                enabled = true,
                                modifier = Modifier.width(220.dp),
                            ) { i -> model.chooseSort(PatientSort.entries[i]) }
                            OutlinedButton(
                                onClick = { CsvShare.share(context, "listado-pacientes-$stamp.csv", ReportQuery.patientsCsv(sorted)) },
                                enabled = sorted.isNotEmpty(),
                                modifier = Modifier.align(Alignment.Bottom),
                            ) { Text("⬇ Exportar CSV") }
                        }
                        if (sorted.isEmpty()) Text("No hay pacientes que exportar", style = MaterialTheme.typography.labelSmall)
                    }
                    if (sorted.isEmpty()) {
                        item(key = "empty-l") { Status("Ningún paciente tiene consultas con estos filtros.") }
                    } else {
                        val page = model.page
                        val pageRows = sorted.drop(page * ReportQuery.PAGE).take(ReportQuery.PAGE)
                        items(pageRows, key = { it.patientId }) { p -> PatientRow(p, onOpenPatient) }
                        item(key = "pages") {
                            val last = (page + 1) * ReportQuery.PAGE >= sorted.size
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { model.page-- }, enabled = page > 0) { Text("‹ Anterior") }
                                Text(
                                    "${page * ReportQuery.PAGE + 1}–${minOf((page + 1) * ReportQuery.PAGE, sorted.size)} de ${ReportQuery.fmt(sorted.size)}",
                                    style = MaterialTheme.typography.labelMedium,
                                    textAlign = TextAlign.Center,
                                    modifier = Modifier.weight(1f),
                                )
                                OutlinedButton(onClick = { model.page++ }, enabled = !last) { Text("Siguiente ›") }
                            }
                        }
                    }
                }
            }
        }
    }
    // Buscar queda fijo abajo, siempre a mano (PAPER §41.3, 2026-12-16).
    Surface(tonalElevation = 3.dp, modifier = Modifier.fillMaxWidth()) {
        Button(
            onClick = { searchAndReveal() },
            enabled = !model.loading,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp)
                .testTag("reportes.buscar"),
        ) { Text(if (model.loading) "Buscando…" else "Buscar") }
    }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Filters(model: ReportsModel, hasDrpro: Boolean) {
    val f = model.filters
    fun set(n: ReportFilters) {
        model.filters = n
    }
    Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DateField("Desde", f.from, true, Modifier.weight(1f)) { set(f.copy(from = it)) }
            DateField("Hasta", f.to, true, Modifier.weight(1f)) { set(f.copy(to = it)) }
        }
        MultiSelectSearch(
            label = "Diagnósticos",
            selected = f.diagnoses,
            onChange = { set(model.filters.copy(diagnoses = it)) },
            placeholder = "Buscar por código CIE-10 o nombre",
            emptyText = "Ningún diagnóstico registrado coincide",
            options = model.diagnoses,
            loading = model.diagnosesLoading,
            loadingText = "Cargando diagnósticos…",
            error = model.diagnosesError,
        )
        MultiSelectSearch(
            label = "Pacientes",
            selected = f.patients,
            onChange = { set(model.filters.copy(patients = it)) },
            placeholder = "Buscar por nombre o cédula",
            emptyText = "Ningún paciente coincide",
            search = model::searchPatients,
        )
        MultiSelectSearch(
            label = "Médicos",
            selected = f.doctors,
            onChange = { set(model.filters.copy(doctors = it)) },
            placeholder = "Buscar por nombre",
            emptyText = "Ningún médico coincide",
            options = model.doctors,
            loading = model.doctorsLoading,
            loadingText = "Cargando médicos…",
            error = model.doctorsError,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Picker(
                label = "Sexo",
                value = ReportQuery.SEXES.firstOrNull { it.first == f.sex }?.second ?: "Todos",
                options = ReportQuery.SEXES.map { it.second },
                enabled = true,
                modifier = Modifier.weight(1f),
            ) { i -> set(f.copy(sex = ReportQuery.SEXES[i].first)) }
            AgeField("Edad mín.", f.ageMin, Modifier.weight(0.8f)) { set(f.copy(ageMin = it)) }
            AgeField("Edad máx.", f.ageMax, Modifier.weight(0.8f)) { set(f.copy(ageMax = it)) }
        }
        MultiSelectSearch(
            label = "Ciudad / sector",
            selected = f.cities,
            onChange = { set(model.filters.copy(cities = it)) },
            placeholder = "Buscar ciudad o sector",
            emptyText = "Ninguna ciudad registrada coincide",
            options = model.cities,
            loading = model.citiesLoading,
            loadingText = "Cargando ciudades…",
            error = model.citiesError,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OptionPicker("Etnia", "Todas", f.ethnicity, ReportQuery.ETHNICITIES, Modifier.weight(1f)) { set(f.copy(ethnicity = it)) }
            OptionPicker("Estado", "Todos", f.status, ReportQuery.STATUSES, Modifier.weight(1f), label = { it.replace('_', ' ') }) {
                set(f.copy(status = it))
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OptionPicker("Prioridad", "Todas", f.priority, ReportQuery.PRIORITIES, Modifier.weight(1f), label = ReportQuery::priorityLabel) {
                set(f.copy(priority = it))
            }
            // Sin espejo de DrPro hay un solo origen: el selector queda a la vista, deshabilitado.
            val origins = listOf("drpro" to "Importados de DrPro", "cepi" to "Capturados aquí")
            Picker(
                label = "Origen",
                value = origins.firstOrNull { it.first == f.origin }?.second ?: "Todos",
                options = listOf("Todos") + origins.map { it.second },
                enabled = hasDrpro,
                reason = if (hasDrpro) null else "Esta organización no importa consultas de otro sistema",
                modifier = Modifier.weight(1f),
            ) { i -> set(f.copy(origin = if (i == 0) "" else origins[i - 1].first)) }
        }
        if (!model.patientsTab) {
            HorizontalDivider()
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Picker(
                    label = "Agrupar por",
                    value = model.groupBy.label,
                    options = Dimension.entries.map { it.label },
                    enabled = true,
                    modifier = Modifier.weight(1f),
                ) { i -> model.chooseGroupBy(Dimension.entries[i]) }
                // «Mes» no va como segunda dimensión, ni la misma que la primera.
                val thenOptions = Dimension.entries.filter { it != model.groupBy && it != Dimension.Month }
                Picker(
                    label = "y luego por",
                    value = model.thenBy?.label ?: "— nada —",
                    options = listOf("— nada —") + thenOptions.map { it.label },
                    enabled = true,
                    modifier = Modifier.weight(1f),
                ) { i -> model.thenBy = if (i == 0) null else thenOptions[i - 1] }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Contar", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                RadioButton(selected = !model.countPatients, onClick = { model.countPatients = false })
                Text("Consultas", modifier = Modifier.clickable { model.countPatients = false })
                RadioButton(selected = model.countPatients, onClick = { model.countPatients = true })
                Text("Pacientes", modifier = Modifier.clickable { model.countPatients = true })
            }
        }
    }
}

@Composable
private fun OptionPicker(
    title: String,
    all: String,
    value: String,
    options: List<String>,
    modifier: Modifier,
    label: (String) -> String = { it },
    onSelect: (String) -> Unit,
) {
    Picker(
        label = title,
        value = if (value.isEmpty()) all else label(value),
        options = listOf(all) + options.map(label),
        enabled = true,
        modifier = modifier,
    ) { i -> onSelect(if (i == 0) "" else options[i - 1]) }
}

@Composable
private fun AgeField(label: String, value: String, modifier: Modifier, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value,
        onValueChange = { v -> onChange(v.filter(Char::isDigit).take(3)) },
        label = { Text(label) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Kpis(values: List<Pair<Int, String>>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
        values.forEach { (n, label) ->
            Row(verticalAlignment = Alignment.Bottom) {
                Text(ReportQuery.fmt(n), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text(" $label", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun CaseRow(r: ReportRow, onOpenPatient: (String) -> Unit) {
    val enabled = r.patientId != null
    OutlinedCard(
        onClick = { r.patientId?.let(onOpenPatient) },
        enabled = enabled,
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (enabled) 1f else 0.6f),
    ) {
        Row(Modifier.padding(10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(r.fecha ?: "—", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(84.dp))
            Column(Modifier.weight(1f)) {
                Text(r.paciente ?: "Paciente sin nombre", fontWeight = FontWeight.Bold)
                r.cedula?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Text(r.diagnostico ?: r.codigoCie10 ?: "Sin diagnóstico", style = MaterialTheme.typography.bodySmall)
                DualDiagnosis.short(r.diagnosticoPrimario, r.diagnosticoEspecialista)?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Text(
                    listOfNotNull(r.sexo, r.edad?.let { "$it años" }, r.medico, ReportQuery.rowPriority(r)).joinToString(" · "),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (!enabled) Text("La consulta no tiene paciente", style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
private fun PatientRow(p: PatientReportRow, onOpenPatient: (String) -> Unit) {
    OutlinedCard(onClick = { onOpenPatient(p.patientId) }, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(ReportQuery.displayName(p), fontWeight = FontWeight.Bold)
            Text(
                listOf(
                    "CC ${p.cedula ?: "—"}",
                    p.sexo ?: "—",
                    p.edad?.let { "$it años" } ?: "edad —",
                    "Cel. ${p.celular ?: "—"}",
                ).joinToString(" · "),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "${p.consultas} consulta${if (p.consultas == 1) "" else "s"} · primera ${p.primera ?: "—"} · última ${p.ultima ?: "—"}",
                style = MaterialTheme.typography.bodySmall,
            )
            Text(
                "Último diagnóstico: ${p.ultimoDiagnostico ?: "—"} · Médico: ${p.ultimoMedico ?: "—"}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun Status(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
}
