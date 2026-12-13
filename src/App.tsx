import { useCallback, useEffect, useState, useRef } from 'react'
import './App.css'

import { CandlestickSeries, createChart, UTCTimestamp, LineSeries, HistogramSeries } from 'lightweight-charts';
import { Currency, IssuedCurrency, IssuedCurrencyAmount } from 'xrpl';
import { StackedBarsSeries } from './plugins/stacked-bars-series/stacked-bars-series';
import { StackedBarsData } from './plugins/stacked-bars-series/data';
// import { TooltipPrimitive } from './plugins/tooltip/tooltip';

type ChartType = 'ALL' | 'AMM' | 'CLOB'
type IntervalType = '1d' | '12h' | '8h' | '4h' | '1h' | '30m' | '15m' | '5m' | '1m'

interface PoolData {
  Account: string
  Asset: Currency
  Asset2: IssuedCurrency
  AuctionSlot?: {
    Account: string
    DiscountedFee: number
    Expiration: number
    Price: IssuedCurrencyAmount
  },
  Flags: number
  LPTokenBalance: IssuedCurrencyAmount,
  OwnerNode: string
  TradingFee: number
  VoteSlots: {
    VoteEntry: {
      Account: string
      TradingFee: number
      VoteWeight: number
    }
  }[]
  index: string
  Balance: number
  updated_at: string // "2025-02-01T13:40:17.392Z"
  PreviousTxnID: string
  PreviousTxnLgrSeq: number
  AssetName: {
    name: string
    desc: string
    account: string
    domain: string
    twitter: string
    verified: boolean
  } | null
  Asset2Name: {
    name: string
    desc: string
    account: string
    domain: string
    twitter: string
    verified: boolean
  } | null
}

type MarketData = {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  base_volume: number;
  counter_volume: number;
  exchanges: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const getAssetName = (AssetName: any, Asset: any) => {
  if (AssetName?.name) return AssetName.name
  if (AssetName?.username) return `${AssetName.username} ${Asset.currency}`
  return 'XRP'
}

// Same order as the stacked volume bar values.
const VOLUME_SERIES = [{ label: 'AMM Volume', color: '#2962FF' }, { label: 'CLOB Volume', color: '#E1575A' }]

const toTime = (item: MarketData) => Math.floor(new Date(item.timestamp).getTime() / 1000) as UTCTimestamp

function App() {
  const [pools, setPools] = useState<PoolData[]>([])
  const [loading, setLoading] = useState<boolean>(false)
  const [selectedPool, setSelectedPool] = useState<number>(0)
  const [pair, setPair] = useState<Record<'base' | 'counter', string> & Record<'baseInfo' | 'counterInfo', { name: string }>>()
  const [chartType, setChartType] = useState<ChartType>('ALL')
  const [ammData, setAmmData] = useState<MarketData[]>([])
  const [clobData, setClobData] = useState<MarketData[]>([])
  const [allData, setAllData] = useState<MarketData[]>([])
  const [interval, setInterval] = useState<IntervalType>('8h')
  const [tempPool, setTempPool] = useState<number>(0)
  const [tempChartType, setTempChartType] = useState<ChartType>('ALL')
  const [tempInterval, setTempInterval] = useState<IntervalType>('8h')

  const chartContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const f = async () => {
      const response = await fetch('https://api.xrpscan.com/api/v1/amm/pools')
      const data = await response.json() as PoolData[]
      const p = data.filter((d) => (!d.Asset.issuer || d.AssetName) && (!d.Asset2.issuer || d.Asset2Name))
      setPools(p)
    }
    f()
  }, [])

  const selectPairFromPool = useCallback((index: number) => {
    if (pools.length === 0) return
    const assetToApiAsset = (asset: Currency) => {
      if (asset.currency === 'XRP')
        return 'XRP'
      return `${asset.issuer}_${asset.currency}`
    }
    const top = pools[index]
    const base = assetToApiAsset(top.Asset)
    const baseInfo = { name: getAssetName(top.AssetName, top.Asset) }
    const counter = assetToApiAsset(top.Asset2)
    const counterInfo = { name: getAssetName(top.Asset2Name, top.Asset2) }

    setPair({
      base,
      counter,
      baseInfo,
      counterInfo
    })
  }, [pools])

  useEffect(() => {
    if (pools.length === 0) return
    selectPairFromPool(selectedPool)
  }, [pools, selectPairFromPool, selectedPool])

  useEffect(() => {
    // Changing pool and interval together fires two fetch rounds; drop the superseded one.
    let stale = false
    const fetchChartData = async () => {
      if (!pair) return
      const { base, counter } = pair
      setLoading(true)
      try {
        const url = `https://xrpldata.inftf.org/v1/iou/market_data/${base}/${counter}?interval=${interval}&limit=321&descending=true`
        const fetchMarketData = async (query: string) => {
          const response = await fetch(url + query)
          if (!response.ok) throw new Error(`market_data responded ${response.status}`)
          return (await response.json() as MarketData[]).reverse()
        }
        // The API returns [] for a series with no trades in the window, and the
        // series can differ in length, so AMM or CLOB alone may be empty or shorter.
        const [ammjson, clobjson, alljson] = await Promise.all([
          fetchMarketData('&only_amm=true'),
          fetchMarketData('&exclude_amm=true'),
          fetchMarketData(''),
        ])
        if (stale) return
        if (alljson.length === 0) alert('No data found')
        setAmmData(ammjson)
        setClobData(clobjson)
        setAllData(alljson)
      } catch (e) {
        console.error(e)
        if (stale) return
        // Clear so the previous pair's chart is not redrawn under the new selection.
        setAmmData([])
        setClobData([])
        setAllData([])
        alert('Failed to fetch chart data')
      } finally {
        if (!stale) setLoading(false)
      }
    }
    fetchChartData()
    return () => { stale = true }
  }, [pair, interval])

  useEffect(() => {
    if (!allData.length || !chartContainerRef.current) return

    const ohlc = (chartType === 'ALL' ? allData : chartType === 'AMM' ? ammData : clobData).map((item) => ({
      time: toTime(item),
      open: item.open,
      high: item.high,
      low: item.low,
      close: item.close,
    }));

    const volumeByTimestamp = (data: MarketData[]) => new Map(data.map(d => [d.timestamp, d.base_volume]))
    const ammVolume = volumeByTimestamp(chartType === 'CLOB' ? [] : ammData)
    const clobVolume = volumeByTimestamp(chartType === 'AMM' ? [] : clobData)
    const data: StackedBarsData[] = allData.map((item) => ({
      time: toTime(item),
      values: [ammVolume.get(item.timestamp) ?? 0, clobVolume.get(item.timestamp) ?? 0],
    }));

    chartContainerRef.current.innerHTML = '';

    const chart = createChart(chartContainerRef.current, {
      autoSize: true,
      // width: 1280,
      // height: 600,
      layout: {
        background: {
          color: '#ffffff',
        },
        textColor: '#000'
      },
      timeScale: {
        fixLeftEdge: true,
        fixRightEdge: true,
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        scaleMargins: {
          top: 0.1,
          bottom: 0.2,
        },
      },
    });

    chart.applyOptions({
      localization: {},
    });

    const candleSeries = chart.addSeries(CandlestickSeries)
    candleSeries.setData(ohlc);

    // const tooltipPrimitive = new TooltipPrimitive({
    //   lineColor: 'rgba(0, 0, 0, 0.2)',
    //   tooltip: {
    //     followMode: 'tracking',
    //   },
    // });
    // candleSeries.attachPrimitive(tooltipPrimitive);

    const volumeSeriesView = new StackedBarsSeries();
    const volumeSeries = chart.addCustomSeries(volumeSeriesView, {
      color: 'black',
      priceScaleId: '',
      priceFormat: { type: 'volume' },
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    })
    volumeSeries.setData(data);

    // Volume tooltip: keyed by the volume data (not the candles), so it also shows
    // at times where the displayed AMM/CLOB series has volume but no candle.
    const container = chartContainerRef.current
    const tooltip = document.createElement('div')
    tooltip.className = 'absolute z-10 hidden pointer-events-none rounded bg-white/90 px-2 py-1 text-xs text-left shadow whitespace-nowrap'
    container.appendChild(tooltip)
    const shown = [chartType !== 'CLOB', chartType !== 'AMM']
    const volumeByTime = new Map(data.map((d) => [d.time as number, d.values]))
    chart.subscribeCrosshairMove(({ time, point }) => {
      const values = volumeByTime.get(time as number)
      if (!values || !point) {
        tooltip.style.display = 'none'
        return
      }
      tooltip.innerHTML = VOLUME_SERIES.map(({ label, color }, i) => shown[i]
        ? `<div><span style="color:${color}">■</span> ${label}: ${values[i].toLocaleString('en-US', { maximumFractionDigits: 6 })}</div>`
        : '').join('')
      tooltip.style.display = 'block'
      // Flip to the other side of the cursor instead of covering the price/time axes.
      const left = point.x + 16
      const top = point.y + 16
      const paneWidth = chart.timeScale().width()
      const paneHeight = container.clientHeight - chart.timeScale().height()
      tooltip.style.left = `${left + tooltip.offsetWidth > paneWidth ? point.x - 16 - tooltip.offsetWidth : left}px`
      tooltip.style.top = `${top + tooltip.offsetHeight > paneHeight ? point.y - 16 - tooltip.offsetHeight : top}px`
    })

    return () => {
      chart.remove();
      tooltip.remove();
    };
  }, [allData, ammData, clobData, chartType])

  // 価格比較チャート用の新しいuseEffect
  const priceCompareChartRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!allData.length || !priceCompareChartRef.current) return

    const ammPriceData = ammData.map((item) => ({ time: toTime(item), value: item.close }));
    const clobPriceData = clobData.map((item) => ({ time: toTime(item), value: item.close }));
    const volumeData = allData.map((item) => ({ time: toTime(item), value: item.base_volume }));

    priceCompareChartRef.current.innerHTML = '';

    const priceCompareChart = createChart(priceCompareChartRef.current, {
      autoSize: true,
      layout: {
        background: {
          color: '#ffffff',
        },
        textColor: '#000'
      },
      timeScale: {
        fixLeftEdge: true,
        fixRightEdge: true,
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        scaleMargins: {
          top: 0.1,
          bottom: 0.2,
        },
      },
    });

    priceCompareChart.applyOptions({
      localization: {},
    });

    // AMM価格ライン
    const ammPriceSeries = priceCompareChart.addSeries(LineSeries, {
      color: '#26a69a',
      lineWidth: 2,
      title: 'AMM Price',
    });
    ammPriceSeries.setData(ammPriceData);

    // CLOB価格ライン
    const clobPriceSeries = priceCompareChart.addSeries(LineSeries, {
      color: '#ff0000',
      lineWidth: 2,
      title: 'CLOB Price',
    });
    clobPriceSeries.setData(clobPriceData);

    const volumeSeries = priceCompareChart.addSeries(HistogramSeries, {
      color: 'black',
      priceScaleId: 'left',
      priceFormat: { type: 'volume' },
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    })
    volumeSeries.setData(volumeData);

    return () => {
      priceCompareChart.remove();
    };
  }, [allData, ammData, clobData]);

  const handleSearch = () => {
    setSelectedPool(tempPool)
    setChartType(tempChartType)
    setInterval(tempInterval)
  }

  console.log(loading, ammData.length, clobData.length)

  return (
    <>
      <h1 className='text-4xl font-semibold my-12'>XRPL AMM/CLOB Chart</h1>
      <div className="flex justify-center gap-4 mb-4">
        <select
          className='select select-bordered max-w-xs text-xl'
          value={tempPool.toString()}
          onChange={(e) => setTempPool(parseInt(e.target.value))}
        >
          {pools.map((pool, index) => {
            const counter = getAssetName(pool.Asset2Name, pool.Asset2)
            const base = getAssetName(pool.AssetName, pool.Asset)
            return <option key={pool.index} value={index}>{counter}/{base}</option>
          })}
        </select>
        <select
          className='select select-bordered max-w-xs text-xl'
          value={tempChartType}
          onChange={(e) => setTempChartType(e.target.value as ChartType)}
        >
          <option value="ALL">ALL</option>
          <option value="AMM">AMM</option>
          <option value="CLOB">CLOB</option>
        </select>
        <select
          className='select select-bordered max-w-xs text-xl'
          value={tempInterval}
          onChange={(e) => setTempInterval(e.target.value as IntervalType)}
        >
          {['1d', '8h', '3h', '1h', '15m', '5m', '1m'].map((interval) => (
            <option key={interval} value={interval}>{interval}</option>
          ))}
        </select>
        <button
          className="btn btn-primary text-xl px-8"
          onClick={handleSearch}
        >
          Search
        </button>
      </div>
      {
        (!loading)
          ? (
            <div className="flex flex-col items-center gap-12">
              <div className="flex flex-col items-center">
                <div ref={chartContainerRef} className="relative w-[1280px] h-[600px]" />
                <div className="w-[1280px] flex justify-end gap-6 mt-4 text-sm">
                  {
                    VOLUME_SERIES.map(({ label, color }) => (
                      <div key={label} className="flex items-center gap-2">
                        <div className="w-4 h-4" style={{ backgroundColor: color }} />
                        <span>{label}</span>
                      </div>
                    ))
                  }
                </div>
              </div>
              <div className="flex flex-col items-center">
                <h2 className="text-2xl font-semibold mb-4">AMM/CLOB Price Changes</h2>
                <div ref={priceCompareChartRef} className="w-[1280px] h-[400px]" />
                <div className="w-[1280px] flex justify-end gap-6 mt-4 text-sm">
                  {
                    [{ label: 'AMM Price', color: '#26a69a' }, { label: 'CLOB Price', color: '#ff0000' }, { label: 'Volume', color: 'black' }].map(({ label, color }) => (
                      <div key={label} className="flex items-center gap-2">
                        <div className="w-4 h-4" style={{ backgroundColor: color }} />
                        <span>{label}</span>
                      </div>
                    ))
                  }
                </div>
              </div>
            </div>
          )
          : (
            <div className='w-[1280px] h-[600px] flex items-center justify-center'>
              <span className="loading loading-bars loading-lg" />
            </div>
          )
      }
      <footer className='text-center text-sm mt-12'>
        <span>
          Powered by API data from&nbsp;
          <a href="https://docs.xrpscan.com/api-documentation/introduction" target='_blank' rel='noopener noreferrer'>XRPScan</a>
          &nbsp;and&nbsp;
          <a href="https://xrpldata.inftf.org/docs" target='_blank' rel='noopener noreferrer'>InFTF</a>.
        </span>
      </footer>
    </>
  )
}

export default App
