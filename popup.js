// popup.js

document.addEventListener("DOMContentLoaded", async () => {
  const outputDiv = document.getElementById("output");
  const API_KEY = 'YOUR_API_KEY';  // Replace with your actual YouTube Data API key
  const API_URL = 'http://localhost:5000';
  const MAX_COMMENTS = 500;

  // The backend returns the sentiment as "1", "0" or "-1"
  const SENTIMENT_NAMES = { "1": "Positive", "0": "Neutral", "-1": "Negative" };
  const SENTIMENT_CLASSES = { "1": "positive", "0": "neutral", "-1": "negative" };

  // Comments are written by strangers: never put them into the page as raw HTML
  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  // insertAdjacentHTML adds to the page without rebuilding what is already there (innerHTML += would)
  function addToOutput(html) {
    outputDiv.insertAdjacentHTML("beforeend", html);
  }

  // Get the current tab's URL
  chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
    const url = tabs[0].url;
    const youtubeRegex = /^https:\/\/(?:www\.)?youtube\.com\/watch\?v=([\w-]{11})/;
    const match = url.match(youtubeRegex);

    if (match && match[1]) {
      const videoId = match[1];
      outputDiv.innerHTML = `<div class="section-title">YouTube Video ID</div><p>${videoId}</p><p>Fetching comments...</p>`;

      const comments = await fetchComments(videoId);
      if (comments.length === 0) {
        addToOutput("<p>No comments found for this video.</p>");
        return;
      }

      addToOutput(`<p>Fetched ${comments.length} comments. Performing sentiment analysis...</p>`);
      const predictions = await getSentimentPredictions(comments);

      if (predictions) {
        // Process the predictions to get sentiment counts and sentiment data
        const sentimentCounts = { "1": 0, "0": 0, "-1": 0 };
        const sentimentData = []; // For trend graph
        const totalSentimentScore = predictions.reduce((sum, item) => sum + parseInt(item.sentiment), 0);
        predictions.forEach((item) => {
          sentimentCounts[item.sentiment]++;
          sentimentData.push({
            timestamp: item.timestamp,
            sentiment: parseInt(item.sentiment)
          });
        });

        // Compute metrics
        const totalComments = comments.length;
        const uniqueCommenters = new Set(comments.map(comment => comment.authorId)).size;
        const totalWords = comments.reduce((sum, comment) => sum + comment.text.split(/\s+/).filter(word => word.length > 0).length, 0);
        const avgCommentLength = (totalWords / totalComments).toFixed(2);
        const avgSentimentScore = (totalSentimentScore / totalComments).toFixed(2);

        // Normalize the average sentiment score (-1 to 1) to a scale of 0 to 10
        const normalizedSentimentScore = (((parseFloat(avgSentimentScore) + 1) / 2) * 10).toFixed(2);

        // Add the Comment Analysis Summary section
        addToOutput(`
          <div class="section">
            <div class="section-title">Comment Analysis Summary</div>
            <div class="metrics-container">
              <div class="metric">
                <div class="metric-title">Total Comments</div>
                <div class="metric-value">${totalComments}</div>
              </div>
              <div class="metric">
                <div class="metric-title">Unique Commenters</div>
                <div class="metric-value">${uniqueCommenters}</div>
              </div>
              <div class="metric">
                <div class="metric-title">Avg Comment Length</div>
                <div class="metric-value">${avgCommentLength} words</div>
              </div>
              <div class="metric">
                <div class="metric-title">Avg Sentiment Score</div>
                <div class="metric-value">${normalizedSentimentScore}/10</div>
              </div>
            </div>
          </div>
        `);

        // Add the Sentiment Analysis Results section with a placeholder for the chart
        addToOutput(`
          <div class="section">
            <div class="section-title">Sentiment Analysis Results</div>
            <p>See the pie chart below for sentiment distribution.</p>
            <div id="chart-container"></div>
          </div>`);
        await fetchAndDisplayImage("/generate_chart", { sentiment_counts: sentimentCounts }, "chart-container", "chart");

        // Add the Sentiment Trend Graph section
        addToOutput(`
          <div class="section">
            <div class="section-title">Sentiment Trend Over Time</div>
            <div id="trend-graph-container"></div>
          </div>`);
        await fetchAndDisplayImage("/generate_trend_graph", { sentiment_data: sentimentData }, "trend-graph-container", "trend graph");

        // Add the Word Cloud section
        addToOutput(`
          <div class="section">
            <div class="section-title">Comment Wordcloud</div>
            <div id="wordcloud-container"></div>
          </div>`);
        await fetchAndDisplayImage("/generate_wordcloud", { comments: comments.map(comment => comment.text) }, "wordcloud-container", "word cloud");

        // Add the top comments section
        addToOutput(`
          <div class="section">
            <div class="section-title">Top 25 Comments with Sentiments</div>
            <ul class="comment-list">
              ${predictions.slice(0, 25).map((item, index) => `
                <li class="comment-item">
                  <span>${index + 1}. ${escapeHtml(item.comment)}</span><br>
                  <span class="comment-sentiment">Sentiment: <span class="${SENTIMENT_CLASSES[item.sentiment]}">${SENTIMENT_NAMES[item.sentiment]}</span></span>
                </li>`).join('')}
            </ul>
          </div>`);
      }
    } else {
      outputDiv.innerHTML = "<p>This is not a valid YouTube URL.</p>";
    }
  });

  async function fetchComments(videoId) {
    let comments = [];
    let pageToken = "";
    try {
      while (comments.length < MAX_COMMENTS) {
        const response = await fetch(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${videoId}&maxResults=100&pageToken=${pageToken}&key=${API_KEY}`);
        const data = await response.json();

        if (data.error) {
          // e.g. wrong API key, quota used up, or comments turned off for this video
          addToOutput(`<p>YouTube API error: ${escapeHtml(data.error.message)}</p>`);
          break;
        }

        if (data.items) {
          data.items.forEach(item => {
            const commentText = item.snippet.topLevelComment.snippet.textOriginal;
            const timestamp = item.snippet.topLevelComment.snippet.publishedAt;
            const authorId = item.snippet.topLevelComment.snippet.authorChannelId?.value || 'Unknown';
            comments.push({ text: commentText, timestamp: timestamp, authorId: authorId });
          });
        }
        pageToken = data.nextPageToken;
        if (!pageToken) break;
      }
    } catch (error) {
      console.error("Error fetching comments:", error);
      addToOutput("<p>Error fetching comments.</p>");
    }
    return comments;
  }

  async function getSentimentPredictions(comments) {
    try {
      const response = await fetch(`${API_URL}/predict_with_timestamps`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comments })
      });
      const result = await response.json();
      if (response.ok) {
        return result; // The result includes the comment, sentiment and timestamp
      } else {
        throw new Error(result.error || 'Error fetching predictions');
      }
    } catch (error) {
      console.error("Error fetching predictions:", error);
      addToOutput("<p>Error fetching sentiment predictions. Is the Flask server running?</p>");
      return null;
    }
  }

  // Ask the backend for an image (pie chart, trend graph or word cloud) and show it inside a container div
  async function fetchAndDisplayImage(endpoint, body, containerId, label) {
    try {
      const response = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch ${label} image`);
      }
      const blob = await response.blob();
      const img = document.createElement('img');
      img.src = URL.createObjectURL(blob);
      img.style.width = '100%';
      img.style.marginTop = '20px';
      document.getElementById(containerId).appendChild(img);
    } catch (error) {
      console.error(`Error fetching ${label} image:`, error);
      document.getElementById(containerId).innerHTML = `<p>Error fetching ${label} image.</p>`;
    }
  }
});
