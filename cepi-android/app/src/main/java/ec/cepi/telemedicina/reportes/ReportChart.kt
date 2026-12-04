package ec.cepi.telemedicina.reportes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.ReportGroup
import ec.cepi.telemedicina.api.ReportSeries

/** Paleta categórica de la web (ReportChart.vue): el color sigue a la clave de la serie. */
private val LIGHT = listOf(0xFF257DE0, 0xFFF47230, 0xFF00B894, 0xFFF2A600, 0xFFEE7FAC, 0xFF008A17, 0xFF6A4CE2).map(::Color)
private val DARK = listOf(0xFF338CED, 0xFFE76624, 0xFF00A888, 0xFFD28E05, 0xFFE24D8B, 0xFF0AAC23, 0xFF9887EF).map(::Color)

/**
 * El gráfico de Reportes (PAPER §41.3): barras horizontales para categorías, columnas para meses;
 * con series, apiladas y con leyenda. Las cifras se ven en cada barra y «▦ Ver tabla» lo muestra
 * como tabla. Dibujado en Compose, sin librerías (PAPER §25.3).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReportChart(
    groups: List<ReportGroup>,
    series: List<ReportSeries>,
    unit: String,
    columns: Boolean,
    title: String,
    groupLabel: String,
) {
    var table by remember { mutableStateOf(false) }
    val dark = isSystemInDarkTheme()
    val palette = if (dark) DARK else LIGHT
    val others = if (dark) Color(0xFF6B7280) else Color(0xFF8A94A3)
    val noData = if (dark) Color(0xFF475569) else Color(0xFFC9D1DB)
    val stacked = series.isNotEmpty()
    val index = series.withIndex().associate { it.value.key to it.index }
    fun colorOf(key: String): Color = when (key) {
        "__otros" -> others
        "" -> noData
        else -> palette[(index[key] ?: 0) % palette.size]
    }
    val unitLabel = if (unit == "pacientes") "Pacientes" else "Consultas"
    val max = groups.maxOfOrNull { it.count } ?: 0

    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextButton(onClick = { table = !table }) { Text(if (table) "📊 Ver gráfico" else "▦ Ver tabla") }
            }
            if (stacked) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    series.forEach { s ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                Modifier
                                    .size(10.dp)
                                    .background(colorOf(s.key), RoundedCornerShape(2.dp)),
                            )
                            Text(" ${s.label}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
            when {
                table -> Table(groups, series, groupLabel, unitLabel)
                columns -> Columns(groups, max, unitLabel, stacked, ::colorOf, palette[0])
                else -> Bars(groups, max, unitLabel, stacked, ::colorOf, palette[0])
            }
        }
    }
}

private fun aria(g: ReportGroup, unitLabel: String): String {
    val parts = g.sub.joinToString(", ") { "${it.label}: ${ReportQuery.fmt(it.count)}" }
    return "${g.label}: ${ReportQuery.fmt(g.count)} ${unitLabel.lowercase()}" + if (parts.isNotEmpty()) " ($parts)" else ""
}

@Composable
private fun Bars(groups: List<ReportGroup>, max: Int, unitLabel: String, stacked: Boolean, colorOf: (String) -> Color, single: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        groups.forEach { g ->
            Column(Modifier.semantics { contentDescription = aria(g, unitLabel) }) {
                Text(g.label, style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val fraction = if (max > 0) g.count.toFloat() / max else 0f
                    Canvas(
                        Modifier
                            .weight(1f)
                            .height(16.dp),
                    ) {
                        val full = size.width * fraction
                        if (!stacked || g.sub.isEmpty()) {
                            drawRect(single, size = Size(full, size.height))
                        } else {
                            var x = 0f
                            g.sub.forEach { s ->
                                val w = if (g.count > 0) full * s.count / g.count else 0f
                                drawRect(colorOf(s.key), topLeft = Offset(x, 0f), size = Size(w, size.height))
                                x += w
                            }
                        }
                    }
                    Text(
                        ReportQuery.fmt(g.count),
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        textAlign = TextAlign.End,
                        modifier = Modifier.width(56.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun Columns(groups: List<ReportGroup>, max: Int, unitLabel: String, stacked: Boolean, colorOf: (String) -> Color, single: Color) {
    val (top, ticks) = ReportQuery.niceScale(max)
    val grid = MaterialTheme.colorScheme.outlineVariant
    Row {
        // Eje vertical con sus marcas.
        Column(Modifier.height(180.dp), verticalArrangement = Arrangement.SpaceBetween, horizontalAlignment = Alignment.End) {
            ticks.reversed().forEach { Text(ReportQuery.fmt(it), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        Row(
            Modifier
                .weight(1f)
                .horizontalScroll(rememberScrollState())
                .padding(start = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            groups.forEach { g ->
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .width(36.dp)
                        .semantics { contentDescription = aria(g, unitLabel) },
                ) {
                    Text(
                        if (groups.size <= 12 && g.count > 0) ReportQuery.fmt(g.count) else "",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Canvas(
                        Modifier
                            .width(28.dp)
                            .height(164.dp),
                    ) {
                        drawLine(grid, Offset(0f, size.height), Offset(size.width, size.height))
                        val h = if (top > 0) size.height * g.count / top else 0f
                        if (!stacked || g.sub.isEmpty()) {
                            drawRect(single, topLeft = Offset(0f, size.height - h), size = Size(size.width, h))
                        } else {
                            var y = size.height
                            g.sub.forEach { s ->
                                val sh = if (g.count > 0) h * s.count / g.count else 0f
                                y -= sh
                                drawRect(colorOf(s.key), topLeft = Offset(0f, y), size = Size(size.width, sh))
                            }
                        }
                    }
                    Text(shortMonth(g.label), style = MaterialTheme.typography.labelSmall, maxLines = 1, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

/** «2026-03» → «mar 26»; cualquier otra etiqueta, recortada. */
private fun shortMonth(label: String): String {
    val m = Regex("^(\\d{4})-(\\d{2})").find(label) ?: return label.take(6)
    val months = listOf("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")
    val (y, mm) = m.destructured
    return "${months.getOrElse(mm.toInt() - 1) { mm }} ${y.takeLast(2)}"
}

@Composable
private fun Table(groups: List<ReportGroup>, series: List<ReportSeries>, groupLabel: String, unitLabel: String) {
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        Row {
            Cell(groupLabel, 160, bold = true)
            series.forEach { Cell(it.label, 90, bold = true, end = true) }
            Cell(unitLabel, 90, bold = true, end = true)
        }
        HorizontalDivider()
        groups.forEach { g ->
            Row {
                Cell(g.label, 160)
                series.forEach { s -> Cell(ReportQuery.fmt(g.sub.firstOrNull { it.key == s.key }?.count ?: 0), 90, end = true) }
                Cell(ReportQuery.fmt(g.count), 90, end = true)
            }
            HorizontalDivider()
        }
    }
}

@Composable
private fun Cell(text: String, width: Int, bold: Boolean = false, end: Boolean = false) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        textAlign = if (end) TextAlign.End else TextAlign.Start,
        modifier = Modifier
            .width(width.dp)
            .padding(4.dp),
    )
}
