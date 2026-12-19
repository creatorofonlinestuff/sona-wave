package handler

import (
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"strings"
)

func criticalBandwidth(freq float64) float64 {
	f := math.Max(freq, 20) / 1000
	return 25 + 75*math.Pow(1+1.4*f*f, 0.69)
}

func plompLevelt(f1, f2 float64) float64 {
	if f1 <= 0 || f2 <= 0 || math.Abs(f2-f1) < 1e-9 {
		return 0
	}
	x := math.Abs(f2-f1) / criticalBandwidth(math.Min(f1, f2))
	return math.Exp(-3.5*x) - math.Exp(-5.75*x)
}

func chordRoughness(freqs []float64, partials int) float64 {
	total := 0.0
	for a := 0; a < len(freqs); a++ {
		for b := a + 1; b < len(freqs); b++ {
			for pa := 1; pa <= partials; pa++ {
				for pb := 1; pb <= partials; pb++ {
					total += plompLevelt(freqs[a]*float64(pa), freqs[b]*float64(pb)) / (float64(pa) * float64(pb))
				}
			}
		}
	}
	return total
}

// Handler answers /api/go/psychoacoustics?freqs=261.63,329.63,392&partials=6
// with the Plomp-Levelt sensory dissonance of the supplied partial stack.
func Handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400")

	raw := r.URL.Query().Get("freqs")
	if raw == "" {
		raw = "261.63,329.63,392"
	}
	parts := strings.Split(raw, ",")
	freqs := make([]float64, 0, len(parts))
	for _, part := range parts {
		value, err := strconv.ParseFloat(strings.TrimSpace(part), 64)
		if err != nil || value <= 0 || value > 22050 {
			continue
		}
		freqs = append(freqs, value)
	}
	if len(freqs) < 2 {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "provide at least two positive frequencies below Nyquist"})
		return
	}

	partials := 6
	if value, err := strconv.Atoi(r.URL.Query().Get("partials")); err == nil && value >= 1 && value <= 16 {
		partials = value
	}

	roughness := chordRoughness(freqs, partials)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"engine":     "go",
		"frequencies": freqs,
		"partials":   partials,
		"roughness":  roughness,
		"label":      roughnessLabel(roughness),
	})
}

func roughnessLabel(value float64) string {
	switch {
	case value < 0.12:
		return "smooth-consonant"
	case value < 0.3:
		return "warm-beating"
	default:
		return "muddy-critical-band"
	}
}
