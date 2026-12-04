import SwiftUI

/// Reglas del selector de prioridad de la franja (PAPER §34). Espejo de `priorityReason` y
/// `canEditEpisodes` de IntakeChat.vue; sin UI, para probarlas.
enum PrioritySelection {
    /// Solo se oculta a quien no puede editar episodios (excepción de permisos).
    static func canEdit(permissions: [String]) -> Bool {
        let def = CEPIAPI.definicionEpisodio
        return ["*:*:*:*", "entity:edit", "entity:\(def):record:edit_all", "entity:\(def):record:edit_own"]
            .contains { permissions.contains($0) }
    }

    /// Por qué no se puede cambiar ahora; `nil` = se puede.
    static func blockReason(
        episode: String?, viewingActive: Bool, episodeLoaded: Bool, episodeStatus: String?, busy: Bool
    ) -> String? {
        guard episode != nil else { return "Elige un paciente con una consulta abierta" }
        if !viewingActive { return "Es una consulta anterior (solo lectura): la prioridad se cambia en la vigente" }
        if !episodeLoaded { return "Cargando el estado de la consulta…" }
        if episodeStatus == "alta" { return "El paciente está de alta: si vuelve, abre una consulta nueva" }
        if busy { return "Espera a que termine la respuesta en curso" }
        return nil
    }

    /// Lo que dice el «✕» cuando se puede tocar o no.
    static func clearHint(current: String?) -> String {
        ClinicalPriority.isKnown(current)
            ? "Volver a la prioridad por defecto (\(ClinicalPriority.defaultLevel.rawValue))"
            : "Sin prioridad elegida: cuenta como \(ClinicalPriority.defaultLevel.rawValue)"
    }
}

/// Urgente · Preferente · Programada · ✕. Siempre se ven; grises con el motivo cuando no
/// aplican. Sin prioridad guardada queda marcada la mínima.
struct PrioritySelector: View {
    /// La prioridad guardada de la consulta (`nil` o vacío = ninguna).
    let value: String?
    let blockReason: String?
    let saving: Bool
    let onSelect: (ClinicalPriority?) -> Void

    var body: some View {
        let current = ClinicalPriority.effective(value)
        let disabled = blockReason != nil || saving
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Text("Prioridad").font(.caption.weight(.bold))
                ForEach(ClinicalPriority.allCases) { level in
                    let on = current == level
                    Button {
                        if level.rawValue != value { onSelect(level) }
                    } label: {
                        Text(level.rawValue)
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .foregroundStyle(on ? Color.white : level.color)
                            .background(on ? level.color : Color.clear, in: Capsule())
                            .overlay(Capsule().strokeBorder(level.color))
                    }
                    .buttonStyle(.plain)
                    .disabled(disabled)
                    .opacity(disabled ? (on ? 0.8 : 0.5) : 1)
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityHint(blockReason ?? (saving ? "Guardando…" : level.hint))
                    .accessibilityIdentifier("prioridad.\(level.rawValue)")
                }
                Button { onSelect(nil) } label: {
                    Text("✕")
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .overlay(Capsule().strokeBorder(.secondary))
                }
                .buttonStyle(.plain)
                .disabled(disabled || !ClinicalPriority.isKnown(value))
                .opacity(disabled || !ClinicalPriority.isKnown(value) ? 0.5 : 1)
                .accessibilityLabel("Quitar la prioridad")
                .accessibilityHint(blockReason ?? (saving ? "Guardando…" : PrioritySelection.clearHint(current: value)))
                .accessibilityIdentifier("prioridad.quitar")
                if saving { ProgressView().controlSize(.mini) }
            }
            if let blockReason {
                Text(blockReason)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
    }
}
