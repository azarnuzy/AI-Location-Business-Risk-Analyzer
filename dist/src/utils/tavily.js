export async function tavilySearch(query) {
    try {
        const response = await fetch("https://api.tavily.com/search", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                api_key: process.env.TAVILY_API_KEY,
                query: query,
                search_depth: "basic",
                max_results: 5,
            }),
        });
        if (!response.ok) {
            throw new Error(`Tavily API error: ${response.statusText}`);
        }
        const data = (await response.json());
        if (!data.results || data.results.length === 0) {
            return "Tidak ada hasil pencarian yang relevan.";
        }
        // Mengambil konten dari setiap hasil dan menggabungkannya menjadi satu string
        const combinedContent = data.results
            .map((result) => result.content)
            .join("\n\n");
        return combinedContent;
    }
    catch (error) {
        console.error("Tavily search error:", error);
        return "Terjadi kesalahan saat mencari informasi dari Tavily.";
    }
}
