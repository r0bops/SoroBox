#![no_std]

//! Private, one-milestone Trustless Work model, NOT the upstream WASM.
//! Trustless-Work/Trustless-Work-Smart-Escrow targets SDK 26; Fork here uses 25.
//! No disputes, upgrades or production funding. Fees are basis points.
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Env,
};

#[contract]
pub struct Escrow;

#[contracttype]
#[derive(Clone)]
struct Terms {
    token: Address,
    client: Address,
    freelancer: Address,
    signer: Address,
    platform: Address,
    amount: i128,
    fee_bps: u32,
    state: State,
}

#[contracttype]
#[derive(Clone, PartialEq)]
enum State {
    Created,
    Funded,
    Approved,
    Released,
}

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Error {
    NotApproved = 1,
    WrongSigner = 2,
}

fn save(env: &Env, terms: &Terms) {
    env.storage().instance().set(&symbol_short!("terms"), terms);
}
fn load(env: &Env) -> Terms {
    env.storage()
        .instance()
        .get(&symbol_short!("terms"))
        .unwrap()
}

#[contractimpl]
impl Escrow {
    #[allow(clippy::too_many_arguments)]
    pub fn initialize_escrow(
        env: Env,
        token: Address,
        client: Address,
        freelancer: Address,
        signer: Address,
        platform: Address,
        amount: i128,
        fee_bps: u32,
    ) {
        client.require_auth();
        assert!(!env.storage().instance().has(&symbol_short!("terms")));
        assert!(amount > 0 && fee_bps <= 10000 && signer != freelancer);
        save(
            &env,
            &Terms {
                token,
                client,
                freelancer,
                signer,
                platform,
                amount,
                fee_bps,
                state: State::Created,
            },
        );
    }

    pub fn fund_escrow(env: Env) {
        let mut t = load(&env);
        t.client.require_auth();
        assert!(t.state == State::Created);
        t.state = State::Funded;
        save(&env, &t);
        token::Client::new(&env, &t.token).transfer(
            &t.client,
            env.current_contract_address(),
            &t.amount,
        );
    }

    pub fn approve_milestone(env: Env) {
        let mut t = load(&env);
        t.client.require_auth();
        assert!(t.state == State::Funded);
        t.state = State::Approved;
        save(&env, &t);
    }

    pub fn release_funds(env: Env, caller: Address) -> Result<(), Error> {
        let mut t = load(&env);
        caller.require_auth();
        if t.state != State::Approved {
            return Err(Error::NotApproved);
        }
        if caller != t.signer {
            return Err(Error::WrongSigner);
        }
        t.state = State::Released;
        save(&env, &t);
        let bps = i128::from(t.fee_bps);
        let fee = (t.amount / 10000) * bps + (t.amount % 10000) * bps / 10000;
        let token = token::Client::new(&env, &t.token);
        let escrow = env.current_contract_address();
        token.transfer(&escrow, &t.freelancer, &(t.amount - fee));
        if fee > 0 {
            token.transfer(&escrow, &t.platform, &fee);
        }
        Ok(())
    }
}
