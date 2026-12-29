package offers

import (
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// The files in testdata are excerpts of what the websites answered in December
// 2026, with everything unused left out.
func testdata(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func check(t *testing.T, got, want []Offer) {
	t.Helper()
	for i := range max(len(got), len(want)) {
		if i >= len(got) {
			t.Errorf("missing %+v", want[i])
		} else if i >= len(want) {
			t.Errorf("unexpected %+v", got[i])
		} else if !reflect.DeepEqual(got[i], want[i]) {
			t.Errorf("got  %+v\nwant %+v", got[i], want[i])
		}
	}
}

func TestCoop(t *testing.T) {
	got, err := parseCoopOffers(testdata(t, "coop-offers.json"))
	if err != nil {
		t.Fatal(err)
	}
	check(t, got, []Offer{ // the cutting board is at its regular price
		{ID: "1617-47034-1000636", Name: "Svenskt smör", Brand: "Sverige/Arla", Size: "500 g", Deal: "45 kr/st", Price: 45, Count: 1, Unit: "st",
			Compare: 90, ComparePer: "kg", Member: true, Limit: "Max 2 st/hushåll",
			Image: "https://res.cloudinary.com/coopsverige/image/upload/c_fit,w_200,h_200,f_auto,q_auto/v1779702317/cloud/688012.png", From: "2026-12-21", To: "2026-12-27"},
		{ID: "1617-37966-1150372", Name: "Sill i glas", Brand: "Abba", Size: "220-245 g", Deal: "3 för 49 kr", Price: 49, Count: 3, Unit: "st",
			Member: true, From: "2026-12-21", To: "2026-12-27"},
		{ID: "1617-47398-1081363", Name: "Vitkål", Brand: "Sverige/Tyskland", Deal: "10 kr/kg", Price: 10, Count: 1, Unit: "kg",
			Compare: 10, ComparePer: "kg", From: "2026-12-21", To: "2026-12-27"},
	})
	got, err = parseCoopOffers([]byte(`{"sortingGroups":[{"offers":[
		{"id":"1","priceInformation":{"discountValue":30,"unit":"st","termStyle":"Percentage Off","quantity":1},"content":{"title":"Lego"}},
		{"id":"2","priceInformation":{"discountValue":30,"unit":"K02","termStyle":"Discount Price","quantity":3},"content":{"title":"Julpapper"}}]}]}`))
	if err != nil {
		t.Fatal(err)
	}
	check(t, got, []Offer{{ID: "1", Name: "Lego", Deal: "30 % rabatt"}, {ID: "2", Name: "Julpapper", Deal: "3 för 30 kr", Price: 30, Count: 3, Unit: "st"}})
	if _, err := parseCoopOffers([]byte(`{"sortingGroups":[{"offers":[{"id":"1","content":{"title":"Smör"}}]}]}`)); err == nil {
		t.Error("an offer without a price should be an error")
	}

	address, key, err := parseCoopStore([]byte(`"ledgerAccountNumber":242000,"dkeUrl":"https://external.api.coop.se/dke/offers/","dkeKey":"abc"`))
	if want := "https://external.api.coop.se/dke/offers/sorting-groups/242000?api-version=v3&clustered=true&grouped=true"; err != nil || address != want || key != "abc" {
		t.Error(address, key, err)
	}
	address, _, err = parseCoopStore([]byte(`"ledgerAccountNumber":16252,"dkeUrl":"https://external.api.coop.se/dke/offers/","dkeKey":"abc"`))
	if err != nil || !strings.Contains(address, "/sorting-groups/016252?") {
		t.Error("a store number has six digits:", address, err)
	}
	if _, _, err := parseCoopStore([]byte(`"ledgerAccountNumber":242000,"dkeUrl":"https://elsewhere.example/","dkeKey":"abc"`)); err == nil {
		t.Error("the key belongs at Coop only")
	}

	branches, err := parseCoopBranches([]byte(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
		<url><loc>https://www.coop.se/butiker-erbjudanden/</loc></url>
		<url><loc>https://www.coop.se/butiker-erbjudanden/stora-coop/stora-coop-boden/</loc></url>
		<url><loc>https://www.coop.se/medlem/</loc></url></urlset>`))
	if want := []Branch{{ID: "stora-coop/stora-coop-boden", Name: "Stora Coop Boden"}}; err != nil || !slices.Equal(branches, want) {
		t.Error(branches, err)
	}
}

func TestCoopImage(t *testing.T) {
	for _, address := range []string{"", "//elsewhere.example/a.png", "http://res.cloudinary.com/coopsverige/image/upload/a.png", coopImages} {
		if got := coopImage(address); got != "" {
			t.Errorf("%q: got %q", address, got)
		}
	}
}

func TestLidl(t *testing.T) {
	got, err := parseLidlOffers(testdata(t, "lidl-page.html"))
	if err != nil {
		t.Fatal(err)
	}
	check(t, got, []Offer{ // the hand mixer isn't food
		{ID: "11215460-2026-12-21", Name: "Blandfärs", Brand: "MATRIKET", Size: "Ca 1 – 1,8 kg", Deal: "89,90 kr/kg", Price: 89.9, Count: 1, Unit: "kg",
			Compare: 89.9, ComparePer: "kg", Regular: 107.9, Member: true, Limit: "Kupong i Lidl Plus",
			Image: "https://www.lidl.se/assets/gcpe99674e0bb924b0caeef641d58a5c87a.png", From: "2026-12-21", To: "2026-12-27"},
		{ID: "11214190-2026-12-21", Name: "Kycklingköttbullar", Brand: "MATRIKET", Size: "350 g", Deal: "2 för 45 kr", Price: 45, Count: 2, Unit: "st",
			Compare: 64.29, ComparePer: "kg", Member: true, From: "2026-12-21", To: "2026-12-27"},
		{ID: "11151055-2026-12-28", Name: "Gurka", Deal: "8,90 kr/st", Price: 8.9, Count: 1, Unit: "st",
			Regular: 14.9, Member: true, From: "2026-12-28", To: "2027-01-03"},
		{ID: "11029624-2026-12-28", Name: "Vitlök", Size: "250 g", Deal: "14,90 kr/st", Price: 14.9, Count: 1, Unit: "st",
			Compare: 59.6, ComparePer: "kg", Regular: 19.9, From: "2026-12-28", To: "2027-01-03"},
	})

	pages := parseLidlFront([]byte(`<a href="/c/store/mandag-soendag/a1"><a href="/c/store/mandag-soendag/a1"><a href="/c/store/sport-fritid/a2"><a href="/c/recept/s3">`))
	if !slices.Equal(pages, []string{"/c/store/mandag-soendag/a1"}) {
		t.Error(pages)
	}
}

func TestParseCompare(t *testing.T) {
	for text, want := range map[string]struct {
		price float64
		per   string
	}{
		"90kr/kg.": {90, "kg"}, "1,67/st.": {1.67, "st"}, "6kr/liter.": {6, "l"}, "1 049,50 kr/kg": {1049.5, "kg"}, "332,92 kr/kg utan spad": {332.92, "kg"},
		"66,67-74,24/kg.": {}, "105,00– 140,00 kr/kg": {}, "Jmfrpris, 31,25-41,67/kg": {}, "": {},
	} {
		if price, per := parseCompare(text); price != want.price || per != want.per {
			t.Errorf("%q: got %v per %q", text, price, per)
		}
	}
}
