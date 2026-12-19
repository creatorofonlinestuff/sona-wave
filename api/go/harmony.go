package handler

import (
	"encoding/json"
	"net/http"
	"strconv"
)

type scale struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Tradition string   `json:"tradition"`
	Intervals []int    `json:"intervals"`
	Ratios    []string `json:"ratios"`
}

var scales = map[string]scale{
	"major":          {"major", "Major (Ionian)", "western", []int{0, 2, 4, 5, 7, 9, 11}, []string{"1/1", "9/8", "5/4", "4/3", "3/2", "5/3", "15/8"}},
	"dorian":         {"dorian", "Dorian", "western", []int{0, 2, 3, 5, 7, 9, 10}, []string{"1/1", "9/8", "6/5", "4/3", "3/2", "5/3", "9/5"}},
	"mixolydian":     {"mixolydian", "Mixolydian", "western", []int{0, 2, 4, 5, 7, 9, 10}, []string{"1/1", "9/8", "5/4", "4/3", "3/2", "5/3", "9/5"}},
	"harmonic-minor": {"harmonic-minor", "Harmonic Minor", "western", []int{0, 2, 3, 5, 7, 8, 11}, []string{"1/1", "9/8", "6/5", "4/3", "3/2", "8/5", "15/8"}},
	"lydian":         {"lydian", "Lydian", "western", []int{0, 2, 4, 6, 7, 9, 11}, []string{"1/1", "9/8", "5/4", "45/32", "3/2", "5/3", "15/8"}},
	"yaman":          {"yaman", "Raag Yaman", "indian", []int{0, 2, 4, 6, 7, 9, 11}, []string{"1/1", "9/8", "5/4", "45/32", "3/2", "5/3", "15/8"}},
	"bhairav":        {"bhairav", "Raag Bhairav", "indian", []int{0, 1, 4, 5, 7, 8, 11}, []string{"1/1", "16/15", "5/4", "4/3", "3/2", "8/5", "15/8"}},
	"kafi":           {"kafi", "Raag Kafi", "indian", []int{0, 2, 3, 5, 7, 9, 10}, []string{"1/1", "9/8", "6/5", "4/3", "3/2", "5/3", "9/5"}},
	"bhairavi":       {"bhairavi", "Raag Bhairavi", "indian", []int{0, 1, 3, 5, 7, 8, 10}, []string{"1/1", "16/15", "6/5", "4/3", "3/2", "8/5", "9/5"}},
	"charukeshi":     {"charukeshi", "Raag Charukeshi", "indian", []int{0, 2, 4, 5, 7, 8, 10}, []string{"1/1", "9/8", "5/4", "4/3", "3/2", "8/5", "9/5"}},
	"kirwani":        {"kirwani", "Raag Kirwani", "indian", []int{0, 2, 3, 5, 7, 8, 11}, []string{"1/1", "9/8", "6/5", "4/3", "3/2", "8/5", "15/8"}},
}

// Handler answers /api/go/harmony?scale=yaman&root=62 with scale intervals,
// just-intonation ratios and MIDI frequencies for the SonaWave frontend.
func Handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800")

	id := r.URL.Query().Get("scale")
	if id == "" {
		id = "yaman"
	}
	selected, ok := scales[id]
	if !ok {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "unknown scale", "scale": id})
		return
	}

	root := 60
	if raw := r.URL.Query().Get("root"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed >= 0 && parsed <= 127 {
			root = parsed
		}
	}

	frequencies := make([]float64, len(selected.Intervals))
	for i, semitones := range selected.Intervals {
		frequencies[i] = 440 * pow2(float64(root+semitones-69)/12)
	}

	_ = json.NewEncoder(w).Encode(map[string]any{
		"engine":      "go",
		"scale":       selected,
		"rootMidi":    root,
		"frequencies": frequencies,
		"tuning":      "just-intonation-shruti",
	})
}

func pow2(x float64) float64 {
	// 2^x without importing math for a tiny hot path.
	result := 1.0
	integer := int(x)
	if x < 0 && float64(integer) != x {
		integer--
	}
	fraction := x - float64(integer)
	// exp(fraction * ln 2) via a short Taylor series around 0.
	term := 1.0
	factor := fraction * 0.6931471805599453
	sum := 1.0
	for i := 1; i <= 12; i++ {
		term *= factor / float64(i)
		sum += term
	}
	result = sum
	for i := 0; i < integer; i++ {
		result *= 2
	}
	for i := 0; i > integer; i-- {
		result /= 2
	}
	return result
}
