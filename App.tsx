/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Grid, TileData, BuildingType, CityStats, AIGoal, NewsItem } from './types';
import { GRID_SIZE, BUILDINGS, TICK_RATE_MS, INITIAL_MONEY } from './constants';
import IsoMap from './components/IsoMap';
import UIOverlay from './components/UIOverlay';
import StartScreen from './components/StartScreen';
import { generateCityGoal, generateNewsEvent } from './services/geminiService';
import { playSound } from './utils/sound';

// Initialize empty grid with island shape generation for 3D visual interest
const createInitialGrid = (): Grid => {
  const grid: Grid = [];
  const center = GRID_SIZE / 2;
  // const radius = GRID_SIZE / 2 - 1;

  for (let y = 0; y < GRID_SIZE; y++) {
    const row: TileData[] = [];
    for (let x = 0; x < GRID_SIZE; x++) {
      // Simple circle crop for island look
      const dist = Math.sqrt((x-center)*(x-center) + (y-center)*(y-center));
      
      row.push({ x, y, buildingType: BuildingType.None, health: 100 });
    }
    grid.push(row);
  }
  return grid;
};

function App() {
  // --- Game State ---
  const [gameStarted, setGameStarted] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);

  const [grid, setGrid] = useState<Grid>(createInitialGrid);
  const [stats, setStats] = useState<CityStats>({ money: INITIAL_MONEY, population: 0, day: 1, happiness: 80, pollution: 0 });
  const [selectedTool, setSelectedTool] = useState<BuildingType>(BuildingType.Road);
  
  // --- AI State ---
  const [currentGoal, setCurrentGoal] = useState<AIGoal | null>(null);
  const [isGeneratingGoal, setIsGeneratingGoal] = useState(false);
  const [newsFeed, setNewsFeed] = useState<NewsItem[]>([]);
  
  // Refs for accessing state inside intervals without dependencies
  const gridRef = useRef(grid);
  const statsRef = useRef(stats);
  const goalRef = useRef(currentGoal);
  const aiEnabledRef = useRef(aiEnabled);

  // Sync refs
  useEffect(() => { gridRef.current = grid; }, [grid]);
  useEffect(() => { statsRef.current = stats; }, [stats]);
  useEffect(() => { goalRef.current = currentGoal; }, [currentGoal]);
  useEffect(() => { aiEnabledRef.current = aiEnabled; }, [aiEnabled]);

  // --- Logic Helpers ---

  const addNewsItem = useCallback((item: NewsItem) => {
    setNewsFeed(prev => [...prev.slice(-12), item]); // Keep last few
  }, []);

  const handleDisaster = useCallback(() => {
    // Select 1-3 random non-empty buildings to damage heavily
    let damageCount = 0;
    const newGrid = gridRef.current.map(row => row.map(tile => {
        if (tile.buildingType !== BuildingType.None && tile.buildingType !== BuildingType.Road && damageCount < 3 && Math.random() < 0.3) {
            damageCount++;
            return { ...tile, health: Math.max(10, (tile.health || 100) - 50) };
        }
        return tile;
    }));
    
    if (damageCount > 0) {
        setGrid(newGrid);
        playSound('error');
    }
  }, []);

  const fetchNewGoal = useCallback(async () => {
    if (isGeneratingGoal || !aiEnabledRef.current) return;
    setIsGeneratingGoal(true);
    // Short delay for visual effect
    await new Promise(r => setTimeout(r, 500));
    
    const newGoal = await generateCityGoal(statsRef.current, gridRef.current);
    if (newGoal) {
      setCurrentGoal(newGoal);
    } else {
      // Retry soon if failed, but only if AI still enabled
      if(aiEnabledRef.current) setTimeout(fetchNewGoal, 5000);
    }
    setIsGeneratingGoal(false);
  }, [isGeneratingGoal]); 

  const fetchNews = useCallback(async () => {
    // chance to fetch news per tick
    if (!aiEnabledRef.current || Math.random() > 0.15) return; 
    const news = await generateNewsEvent(statsRef.current, null);
    if (news) {
        addNewsItem(news);
        // If negative news, trigger a mini disaster/decay event
        if (news.type === 'negative') {
            handleDisaster();
        }
    }
  }, [addNewsItem, handleDisaster]);


  // --- Initial Setup ---
  useEffect(() => {
    if (!gameStarted) return;

    addNewsItem({ id: Date.now().toString(), text: "Welcome to SkyMetropolis. Terrain generation complete.", type: 'positive' });
    
    if (aiEnabled) {
      // @google/genai-api-key-fix: The API key's availability is a hard requirement and should not be checked in the UI.
      fetchNewGoal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameStarted]);


  // --- Game Loop ---
  useEffect(() => {
    if (!gameStarted) return;

    const intervalId = setInterval(() => {
      // 1. Calculate income/pop gen and Apply Decay
      let dailyIncome = 0;
      let capacityGrowth = 0; // The standard growth rate provided by housing
      let totalPollution = 0;
      let buildingCounts: Record<string, number> = {};
      let hasDecayChanges = false;
      
      const currentMoney = statsRef.current.money;
      const currentHappiness = statsRef.current.happiness;
      
      const newGrid = gridRef.current.map(row => row.map(tile => {
        if (tile.buildingType !== BuildingType.None) {
          const config = BUILDINGS[tile.buildingType];
          dailyIncome += config.incomeGen;
          capacityGrowth += config.popGen;
          totalPollution += config.pollution; // Add pollution based on building type
          buildingCounts[tile.buildingType] = (buildingCounts[tile.buildingType] || 0) + 1;

          // Building Health Logic
          if (tile.buildingType !== BuildingType.Road) {
              let newHealth = tile.health !== undefined ? tile.health : 100;
              
              // Natural Decay Chance (1/200 chance per tick)
              if (Math.random() < 0.005) {
                  newHealth -= 10;
                  hasDecayChanges = true;
              }
              
              // Neglect Decay (If in debt, 10% chance per tick for significant damage)
              if (currentMoney < 0 && Math.random() < 0.1) {
                  newHealth -= 20;
                  hasDecayChanges = true;
              }

              // Check collapse
              if (newHealth <= 0) {
                  playSound('demolish');
                  return { ...tile, buildingType: BuildingType.None, health: 100 };
              }

              return { ...tile, health: newHealth };
          }
        }
        return tile;
      }));

      if (hasDecayChanges) {
          setGrid(newGrid);
      }
      
      // Cap pollution between 0 and 100
      // 10 factories = 80 pollution. 10 parks = -50 pollution.
      const normalizedPollution = Math.max(0, Math.min(100, totalPollution));

      // --- Happiness Logic ---
      const parkCount = buildingCounts[BuildingType.Park] || 0;
      const comCount = buildingCounts[BuildingType.Commercial] || 0;

      // Base 80 (Optimistic). Modifiers:
      // - Pollution: -1 per point (Heavy impact)
      // - Park: +2 (Nature bonus beyond just cleaning pollution)
      // - Commercial: +2 (Services)
      let targetHappiness = 80 - normalizedPollution + (parkCount * 2) + (comCount * 2);
      targetHappiness = Math.max(0, Math.min(100, targetHappiness));

      // Smooth transition (weighted average)
      const newHappiness = Math.round(currentHappiness * 0.9 + targetHappiness * 0.1);


      // --- Effects Calculation ---

      // 1. Productivity (Income)
      let incomeMultiplier = 1;
      if (newHappiness < 50) {
        // Linear drop from 100% at 50 happiness to 0% at 0 happiness
        incomeMultiplier = newHappiness / 50;
      } else {
        // Bonus up to 125% at 100 happiness
        incomeMultiplier = 1 + ((newHappiness - 50) / 200);
      }
      dailyIncome = Math.floor(dailyIncome * incomeMultiplier);


      // 2. Population Growth / Decline
      const resCount = buildingCounts[BuildingType.Residential] || 0;
      const maxPop = resCount * 50; // 50 people per house max
      let popChange = 0;

      if (newHappiness < 40) {
        // Emigration: People leave if unhappy, regardless of housing
        popChange = -Math.max(5, Math.floor(statsRef.current.population * 0.05));
      } else {
        // Growth: Based on housing capacity rate
        popChange = capacityGrowth;
        // Happiness Bonus: If > 80, immigration fills houses 50% faster
        if (newHappiness > 80) popChange = Math.floor(popChange * 1.5);
      }

      // Apply population change
      let newPop = statsRef.current.population + popChange;
      
      // Cap at capacity (unless dropping, which is handled by previous logic, but we must respect maxPop on growth)
      if (popChange > 0 && newPop > maxPop) newPop = maxPop;
      
      // Logic for leaving if no homes exist (override)
      if (resCount === 0 && statsRef.current.population > 0) {
        newPop = Math.max(0, statsRef.current.population - 10);
      }
      if (newPop < 0) newPop = 0;


      // Update Stats
      setStats(prev => {
        const newStats = {
          money: prev.money + dailyIncome,
          population: newPop,
          day: prev.day + 1,
          happiness: newHappiness,
          pollution: normalizedPollution
        };
        
        // 3. Check Goal Completion
        const goal = goalRef.current;
        if (aiEnabledRef.current && goal && !goal.completed) {
          let isMet = false;
          if (goal.targetType === 'money' && newStats.money >= goal.targetValue) isMet = true;
          if (goal.targetType === 'population' && newStats.population >= goal.targetValue) isMet = true;
          if (goal.targetType === 'building_count' && goal.buildingType) {
            if ((buildingCounts[goal.buildingType] || 0) >= goal.targetValue) isMet = true;
          }

          if (isMet) {
            setCurrentGoal({ ...goal, completed: true });
            playSound('success'); // Play sound on auto-completion
          }
        }

        return newStats;
      });

      // 4. Trigger news
      fetchNews();

    }, TICK_RATE_MS);

    return () => clearInterval(intervalId);
  }, [fetchNews, gameStarted]);


  // --- Interaction Logic ---

  const handleTileClick = useCallback((x: number, y: number) => {
    if (!gameStarted) return; // Prevent clicking through start screen

    const currentGrid = gridRef.current;
    const currentStats = statsRef.current;
    const tool = selectedTool; // Capture current tool
    
    if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) return;

    const currentTile = currentGrid[y][x];
    const buildingConfig = BUILDINGS[tool];

    // Bulldoze logic
    if (tool === BuildingType.None) {
      if (currentTile.buildingType !== BuildingType.None) {
        const demolishCost = 5;
        if (currentStats.money >= demolishCost) {
            const newGrid = currentGrid.map(row => [...row]);
            newGrid[y][x] = { ...currentTile, buildingType: BuildingType.None, health: 100 };
            setGrid(newGrid);
            setStats(prev => ({ ...prev, money: prev.money - demolishCost }));
            playSound('demolish');
        } else {
            addNewsItem({id: Date.now().toString(), text: "Cannot afford demolition costs.", type: 'negative'});
            playSound('error');
        }
      }
      return;
    }

    // Placement Logic
    if (currentTile.buildingType === BuildingType.None) {
      if (currentStats.money >= buildingConfig.cost) {
        // Deduct cost
        setStats(prev => ({ ...prev, money: prev.money - buildingConfig.cost }));
        
        // Place building
        const newGrid = currentGrid.map(row => [...row]);
        newGrid[y][x] = { ...currentTile, buildingType: tool, health: 100 }; // Init full health
        setGrid(newGrid);
        playSound('place');
      } else {
        // Not enough money feedback
        addNewsItem({id: Date.now().toString() + Math.random(), text: `Treasury insufficient for ${buildingConfig.name}.`, type: 'negative'});
        playSound('error');
      }
    }
  }, [selectedTool, addNewsItem, gameStarted]);

  const handleClaimReward = () => {
    if (currentGoal && currentGoal.completed) {
      setStats(prev => ({ ...prev, money: prev.money + currentGoal.reward }));
      addNewsItem({id: Date.now().toString(), text: `Goal achieved! ${currentGoal.reward} deposited to treasury.`, type: 'positive'});
      setCurrentGoal(null);
      fetchNewGoal();
      playSound('success');
    }
  };

  const handleStart = (enabled: boolean) => {
    playSound('click'); // Initialize audio context on interaction
    setAiEnabled(enabled);
    setGameStarted(true);
  };

  const handleToolSelect = (type: BuildingType) => {
    setSelectedTool(type);
    playSound('click');
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden selection:bg-transparent selection:text-transparent bg-sky-900">
      {/* 3D Rendering Layer - Always visible now, providing background for start screen */}
      <IsoMap 
        grid={grid} 
        onTileClick={handleTileClick} 
        hoveredTool={selectedTool}
        population={stats.population}
        pollution={stats.pollution}
      />
      
      {/* Start Screen Overlay */}
      {!gameStarted && (
        <StartScreen onStart={handleStart} />
      )}

      {/* UI Layer */}
      {gameStarted && (
        <UIOverlay
          stats={stats}
          selectedTool={selectedTool}
          onSelectTool={handleToolSelect}
          currentGoal={currentGoal}
          newsFeed={newsFeed}
          onClaimReward={handleClaimReward}
          isGeneratingGoal={isGeneratingGoal}
          aiEnabled={aiEnabled}
        />
      )}

      {/* CSS for animations and utility */}
      <style>{`
        @keyframes fade-in { from { opacity: 0; transform: translateX(-10px); } to { opacity: 1; transform: translateX(0); } }
        .animate-fade-in { animation: fade-in 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        
        .mask-image-b { -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 15%); mask-image: linear-gradient(to bottom, transparent 0%, black 15%); }
        
        /* Vertical text for toolbar label */
        .writing-mode-vertical { writing-mode: vertical-rl; text-orientation: mixed; }
        
        /* Custom scrollbar for news */
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: rgba(0,0,0,0.2); }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.2); border-radius: 2px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.3); }
      `}</style>
    </div>
  );
}

export default App;