#![no_std]

//! Local test units only. This fixture is independent of native XLM funding.
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};

#[contract]
pub struct Balances;

#[contractimpl]
impl Balances {
    /// Set up a supply once in a fresh sandbox.
    pub fn initialize(env: Env, owner: Address, amount: i128) {
        let store = env.storage().instance();
        let initialized = symbol_short!("init");
        assert!(!store.has(&initialized) && amount > 0);
        store.set(&initialized, &true);
        store.set(&owner, &amount);
    }

    /// Read an actor's local test units.
    pub fn balance(env: Env, account: Address) -> i128 {
        env.storage().instance().get(&account).unwrap_or(0)
    }

    /// Transfer between two private actors. Authorization uses the trusted Fork host.
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let available = Self::balance(env.clone(), from.clone());
        assert!(from != to && amount > 0 && amount <= available);
        let received = Self::balance(env.clone(), to.clone());
        let store = env.storage().instance();
        store.set(&from, &(available - amount));
        store.set(&to, &(received + amount));
    }
}
