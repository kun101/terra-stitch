import {
  Chart,
  CategoryScale,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';

Chart.register(
  CategoryScale,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
);

export function renderPriceChart(canvas, existingChart, priceHistory) {
  const history = priceHistory || [];
  const labels = history.map((point) => point.label);
  const prices = history.map((point) => point.price);
  const demand = history.map((point) => point.demand);

  let chart = existingChart;
  if (chart && chart.canvas !== canvas) {
    chart.destroy();
    chart = null;
  }

  if (!chart) {
    return new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Price (USD)',
            data: prices,
            borderColor: '#b4552d',
            backgroundColor: 'rgba(180, 85, 45, 0.12)',
            fill: true,
            tension: 0.35,
            pointRadius: 2,
            borderWidth: 2,
            yAxisID: 'y',
          },
          {
            label: 'Demand index',
            data: demand,
            borderColor: '#7d8a6d',
            borderDash: [5, 4],
            tension: 0.35,
            pointRadius: 0,
            borderWidth: 2,
            yAxisID: 'y1',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, usePointStyle: true } },
          tooltip: { backgroundColor: '#2f2a25', padding: 10 },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#7b6f63' } },
          y: {
            beginAtZero: false,
            ticks: { color: '#7b6f63', callback: (value) => `$${value}` },
            grid: { color: 'rgba(123, 111, 99, 0.14)' },
          },
          y1: {
            position: 'right',
            beginAtZero: true,
            max: 100,
            ticks: { color: '#7b6f63' },
            grid: { display: false },
          },
        },
      },
    });
  }

  chart.data.labels = labels;
  chart.data.datasets[0].data = prices;
  chart.data.datasets[1].data = demand;
  chart.update();
  return chart;
}
